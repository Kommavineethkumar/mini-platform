// @vitest-environment happy-dom
// What a made app reads from the person's other apps, as they chose it (core/app/sources.ts, docs/design/builder-app-sources.md):
// each action under each choice, what would leak around it, the installed page with its panel, and jobs and tools in the worker.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Window } from "happy-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readCatalog } from "../src/core/app/crossApp";
import { surfacesOf } from "../src/core/app/surfaces";
import { SOURCE_RULES, SOURCES_PREFIX, type SourceChoice, sourceApps, sourceGate, sourceOf } from "../src/core/app/sources";
import { onSourcesPackaging, SOURCES_SETTING, sourcesOn } from "../src/core/app/sourcesSwitch";
import { draftOf } from "../src/core/blueprints";
import { draftToManifest } from "../src/core/generate";
import { installPackage } from "../src/core/package";
import { buildAppDoc } from "../src/core/preview";
import type { AppDraft, Draft } from "../src/core/types";
import { unzipStored } from "../src/core/zip";

// biome-ignore lint/suspicious/noExplicitAny: other apps' answers and stored values are read field by field below
type Json = any;
const uses = (ids: string[]) => `<!doctype html><html><head><title>T</title></head><body><script>${ids.map((id) => `mini.use("${id}", {});`).join("\n")}</script></body></html>`;

/** What the four apps hold. The word "secret" is only in what a choice leaves out. */
const NOTES: Json[] = [
  { id: "n1", title: "Goa trip", text: "Goa trip\npack #travel", pinned: true, kind: "note", updatedAt: 3 },
  { id: "n2", title: "Secret plan", text: "Secret plan\n#travels far", pinned: false, kind: "note", updatedAt: 2 },
  { id: "n3", title: "Hotel", text: "Hotel\n(#Travel) in goa", pinned: false, kind: "note", updatedAt: 1 },
];
const TASKS: Json[] = [
  { id: "t1", title: "Book taxi", column: "To do", columnId: "todo", assignee: "Asha", labels: ["Home"], due: null, blocked: true, blockedBy: ["Secret raise"] },
  { id: "t2", title: "Secret raise", column: "Doing", columnId: "doing", assignee: "Sam", labels: ["work"], due: null },
  { id: "t3", title: "Pay rent", column: "Doing", columnId: "doing", assignee: null, labels: ["home", "money"], due: null },
];
const COLUMNS = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }];
const todo = (n: Json) => ({ noteId: n.id, noteTitle: n.title, text: `do ${n.title}` });
const FILES: Record<string, string[]> = { "": ["Trip/", "Trip secret/", "secret.txt"], Trip: ["Budget.csv", "Photos/"], "Trip/Photos": ["a.png"], "Trip secret": ["x.txt"] };
const EVENT = { id: "e1", title: "Dentist", start: "2026-12-28T10:00", end: "2026-12-28T10:30", day: "2026-12-28", kind: "meeting", people: ["Secret Sam"], host: "Secret Sam", notes: "secret notes", link: "https://secret.example", answers: { coming: ["Secret Sam"] }, leads: "Secret Sam", yours: true };

const ANSWERS: Record<string, (input: Json) => Json> = {
  "notes.list.v1": (i) => {
    const all = NOTES.filter((n) => !i.pinned || n.pinned);
    return { notes: all.slice(0, i.limit ?? 200), ...(i.total ? { total: all.length } : {}) };
  },
  "notes.search.v1": (i) => ({ notes: NOTES.filter((n) => n.text.toLowerCase().includes(i.query)).slice(0, i.limit ?? 50).map((n) => ({ ...n, snippet: n.text })) }),
  "notes.get.v1": (i) => ({ note: NOTES.find((n) => n.id === i.id) }),
  "notes.todos.open.v1": (i) => ({ todos: NOTES.map(todo).slice(0, i.limit ?? 200), count: 3, notes: 3, text: "### Secret plan" }),
  "notes.todos.dated.v1": () => ({ todos: NOTES.map(todo), more: true }),
  "notes.todos.ticked.v1": () => ({ todos: NOTES.map(todo), more: true }),
  "notes.unchanged.v1": () => ({ notes: NOTES.map(({ id, title, updatedAt }) => ({ id, title, updatedAt })), count: 3, text: "Secret plan" }),
  "notes.meeting.find.v1": () => ({ note: { noteId: "n1", openTodos: 1 }, last: { noteId: "n2", openTodos: 9 }, bring: 4 }),
  "notes.revisions.list.v1": () => ({ revisions: [{ text: "older" }] }),
  "notes.export.v1": (i) => ({ fileName: "x.md", mime: "text/markdown", text: NOTES.find((n) => n.id === i.id)?.text }),
  "notes.about.v1": () => ({ subject: { url: "https://a.example" }, sections: [{ id: "clips", title: "Clips", total: 3, notes: NOTES }, { id: "same", title: "Same site", total: 1, notes: [NOTES[1]] }] }),
  "notes.trash.list.v1": () => ({ notes: NOTES }),
  "notes.export.all.v1": () => ({ files: [{ name: "Secret plan", content: "" }], count: 1, text: "" }),
  "teamboard.tasks.list.v1": (i) => i.project ? { board: { workspace: "Studio", project: "Other", columns: COLUMNS }, tasks: [{ ...TASKS[0], id: "t9", title: "Secret of another project" }] } : ({
    board: { workspace: "Studio", project: null, columns: COLUMNS, doneColumn: "doing" },
    tasks: TASKS.filter((t) => (!i.column || [t.columnId, t.column.toLowerCase()].includes(i.column.toLowerCase())) && (!i.label || t.labels.some((l: string) => l.toLowerCase() === i.label.toLowerCase())) && (i.assignee !== "me" || t.assignee === "Asha")).slice(0, i.limit ?? 200),
  }),
  "teamboard.task.get.v1": (i) => ({ ...TASKS.find((t) => t.id === i.id), text: "words", count: 1 }),
  "teamboard.report.v1": (i) => ({ done: [], overdue: TASKS.filter((t) => i.assignee !== "me" || t.assignee === "Asha"), soon: [], stuck: [], counts: { open: i.assignee === "me" ? 1 : 3 }, text: "" }),
  "teamboard.today.list.v1": () => ({ day: "2026-12-28", tasks: TASKS }),
  "teamboard.work.tasks.v1": () => ({ tasks: TASKS, total: 3 }),
  "teamboard.fields.list.v1": () => ({ columns: COLUMNS, fields: [], cardFields: [], template: null }),
  "teamboard.export.v1": () => ({ csv: "Secret raise" }),
  "files.list.v1": (i) => ({ path: i.path ?? "", name: "x", entries: (FILES[i.path ?? ""] ?? []).map((f) => ({ path: [i.path, f.replace("/", "")].filter(Boolean).join("/"), name: f.replace("/", ""), kind: f.endsWith("/") ? "dir" : "file" })) }),
  "files.read.v1": (i) => ({ path: i.path, size: 1, preview: { kind: "text", content: i.path } }),
  "files.picture.read.v1": (i) => ({ path: i.path, data: "" }),
  "files.search.v1": (i) => ({ results: [{ path: `${i.path || "Trip secret"}/x.txt` }, { path: "Trip secret/x.txt" }], bytesScanned: 99, truncated: false }),
  "files.trash.list.v1": () => ({ items: [{ id: "a", from: "Trip/old.txt" }, { id: "b", from: "secret.txt" }, { id: "c", from: "trip/secret" }] }),
  "files.bookmark.list.v1": () => ({ bookmarks: ["Trip/Photos", "Trip secret"] }),
  "files.checkpoint.list.v1": () => ({ checkpoints: [{ id: "1", path: "Trip/a" }, { id: "2", path: "secret.txt" }] }),
  "files.checkpoint.diff.v1": (i) => ({ checkpoint: { path: i.id === "1" ? "Trip/a" : "secret.txt" }, diff: "secret" }),
  "schedule.events.list.v1": () => ({ events: [EVENT, { title: "A private event", start: "2026-12-28T12:00", end: "2026-12-28T13:00", day: "2026-12-28", busy: true }], othersBusy: [{ person: "Secret Sam", start: 1, end: 2 }], from: "2026-12-28", to: "2026-12-28", now: "2026-12-28T09:00", truncated: false, untrusted: {}, count: 2, text: "Dentist with Secret Sam" }),
  "schedule.event.get.v1": () => ({ ...EVENT, id: "e1", date: "Mon 28 Dec", when: "Mon 28 Dec, 10:00 to 10:30", who: "Secret Sam", noteKey: "e1", text: "Dentist with Secret Sam. secret notes", count: 1 }),
  "schedule.time.open.v1": () => ({ times: [{ start: "a", end: "b" }] }),
  "capital.expenses.list.v1": () => ({ expenses: [1] }),
};
const ALL = Object.keys(ANSWERS);

/** The gate of an app that reads `ids`, over the choices in `saved`. */
function gated(saved: Record<string, unknown>, ids = ALL) {
  const sent: Array<[string, Json]> = [];
  // One app at a time: together these are more actions than one app may name.
  const apps = [...new Set(ids.map(sourceOf))].flatMap((ns) => sourceApps(uses(ids.filter((id) => sourceOf(id) === ns))));
  const gate = sourceGate({ prefix: SOURCES_PREFIX, offer: true, apps }, SOURCE_RULES as never);
  const kv = { cap: async () => ({ entries: Object.entries(saved).map(([k, value]) => ({ key: SOURCES_PREFIX + k, value })) }) };
  const ask = async (action: string, input: unknown) => {
    sent.push([action, input]);
    return structuredClone(ANSWERS[action]?.(input ?? {}));
  };
  return { gate, sent, use: (action: string, input?: unknown): Promise<Json> => gate.use(kv, action, input, ask) as Promise<Json> };
}
const refused = (app: string) => `You chose what this app reads from ${app}, and this is not part of it.`;
const titles = (list: Json[]) => list.map((n) => n.title);

describe("the switch and the apps", () => {
  it("is off by default, in Builder's own settings", () => {
    const manifest = JSON.parse(readFileSync(join(__dirname, "../manifest.json"), "utf8")) as { settings: { key: string; default?: unknown }[] };
    expect(manifest.settings.find((s) => s.key === SOURCES_SETTING)?.default).toBe(false);
    expect([undefined, {}, { [SOURCES_SETTING]: "yes" }, { [SOURCES_SETTING]: true }].map(sourcesOn)).toEqual([false, false, false, true]);
  });

  it("finds the app of an action from its id alone", () => {
    expect(["notes.todos.open.v1", "files.folder.checkpoint.list.v1", "com.acme.shop.orders.list.v1", "com.acme.shop.convert.v1"].map(sourceOf)).toEqual(["notes", "files", "com.acme.shop", "com.acme.shop"]);
    expect(sourceApps(uses(["teamboard.tasks.list.v1", "com.acme.shop.orders.list.v1", "teamboard.report.v1"]))).toEqual([
      { ns: "teamboard", name: "Board", ids: ["teamboard.tasks.list.v1", "teamboard.report.v1"], titles: ["Tasks", "Report"] },
      { ns: "com.acme.shop", name: "Shop", ids: ["com.acme.shop.orders.list.v1"], titles: ["Orders"] },
    ]);
    const catalog = readCatalog([{ id: "capital.expenses.list.v1", title: "List expenses", appName: "Money", sideEffect: "none", handler: "worker" }]);
    expect(sourceApps(uses(["capital.expenses.list.v1"]), catalog)[0]).toMatchObject({ name: "Money", titles: ["List expenses"] });
  });

  it("takes the tables of an app made here as one app, and keeps what was chosen for one of them", async () => {
    const ids = ["local.crm.customers.list.v1", "local.crm.deals.list.v1"];
    expect(sourceApps(uses([...ids, "local.shop.report.v1"])).map((a) => [a.ns, a.ids.length])).toEqual([["local.crm", 2], ["local.shop", 1]]);
    for (const saved of [{ "local.crm.customers": { how: "off" } }, { local: { how: "off" } }, { "local.crm": { how: "off" }, "local.crm.deals": { how: "all" } }]) {
      const { use, sent } = gated(saved, ids);
      await expect(use(ids[1] as string)).rejects.toThrow("is switched off for this app.");
      expect(sent).toEqual([]);
    }
    // The app's own choice is newer, and another app's says nothing about it.
    for (const saved of [{ "local.crm": { how: "all" }, "local.crm.customers": { how: "off" } }, { "local.crmx.deals": { how: "off" } }]) {
      const { use, sent } = gated(saved, ids);
      await use(ids[1] as string);
      expect(sent.length).toBe(1);
    }
  });

  it("narrows only actions those apps have, and refuses one it does not know", async () => {
    for (const [app, make] of Object.entries(SOURCE_RULES)) {
      const { actions } = JSON.parse(readFileSync(join(__dirname, `../../${app}/manifest.json`), "utf8")) as { actions: { id: string; sideEffect: string }[] };
      for (const id of Object.keys(make().reads)) expect(actions.find((a) => a.id === id)?.sideEffect, id).toBe("none");
    }
    // What an app gains later is refused under a choice until it is decided here how it is narrowed.
    const { use, sent } = gated({ notes: { how: "pinned" } }, ["notes.list.v1", "notes.mood.v1"]);
    await expect(use("notes.mood.v1")).rejects.toThrow(refused("Notes"));
    await expect(use("notes.search.v1")).rejects.toThrow("This app may not use that.");
    expect(sent).toEqual([]);
  });
});

describe("no choice, off, and a choice that cannot be read", () => {
  it("passes everything through as it was while nothing is chosen", async () => {
    for (const saved of [{}, { notes: { how: "all" } }]) {
      const { use, sent } = gated(saved);
      expect((await use("notes.list.v1", { limit: 2, total: true }))).toEqual({ notes: NOTES.slice(0, 2), total: 3 });
      expect(sent).toEqual([["notes.list.v1", { limit: 2, total: true }]]);
    }
  });

  it("reads nothing from an app that is off, and leaves the others alone", async () => {
    const { use, sent } = gated({ notes: { how: "off", was: { how: "pinned" } }, capital: { how: "off" } });
    for (const id of ALL.filter((a) => a.startsWith("notes."))) await expect(use(id, { id: "n1" }), id).rejects.toThrow("Notes is switched off for this app.");
    await expect(use("capital.expenses.list.v1")).rejects.toThrow("Capital is switched off for this app.");
    expect(sent).toEqual([]);
    expect((await use("teamboard.tasks.list.v1")).tasks).toHaveLength(3);
  });

  it("refuses when Mini does not say what was chosen, and when it makes no sense", async () => {
    const nothing = "Mini could not read what you chose for Notes, so nothing was read from it.";
    const gate = gated({}).gate;
    const ask = vi.fn();
    for (const cap of [async () => { throw new Error("offline"); }, async () => null, async () => ({})]) await expect(gate.use({ cap }, "notes.list.v1", {}, ask)).rejects.toThrow(nothing);
    for (const saved of [null, "pinned", {}, { how: "newer" }, { how: "word" }, { how: "word", word: "#" }, { how: "picked" }, { how: "column", name: "To do" }]) {
      const { use, sent } = gated({ notes: saved });
      await expect(use("notes.list.v1"), JSON.stringify(saved)).rejects.toThrow(nothing);
      expect(sent).toEqual([]);
    }
    await expect(gated({ files: { how: "folder", path: "" } }).use("files.list.v1")).rejects.toThrow("Files");
    await expect(gated({ files: { how: "folder", path: "a/../.." } }).use("files.list.v1")).rejects.toThrow("Files");
    expect(ask).not.toHaveBeenCalled();
  });

  it("checks what is sent, not an object that says something else the second time", async () => {
    let asked = 0;
    const input = { get id() { return ++asked === 1 ? "n1" : "n2"; } };
    const { use, sent } = gated({ notes: { how: "picked", ids: ["n1"] } });
    expect((await use("notes.get.v1", input)).note.id).toBe("n1");
    expect(sent).toEqual([["notes.get.v1", { id: "n1" }]]);
  });
});

describe("Notes", () => {
  const WAYS: Array<[string, SourceChoice, string[]]> = [
    ["pinned", { how: "pinned" }, ["n1"]],
    ["a word", { how: "word", word: "GOA" }, ["n1", "n3"]],
    ["a tag, whole and any case", { how: "word", word: "#travel" }, ["n1", "n3"]],
    ["picked", { how: "picked", ids: ["n3"] }, ["n3"]],
  ];
  it.each(WAYS)("%s: every read gives those notes and says nothing of the others", async (_name, choice, ids) => {
    const { use } = gated({ notes: choice });
    expect((await use("notes.list.v1", { total: true }))).toEqual({ notes: NOTES.filter((n) => ids.includes(n.id)), total: ids.length });
    expect((await use("notes.list.v1", { limit: 1 })).notes.map((n: Json) => n.id)).toEqual(ids.slice(0, 1));
    expect((await use("notes.search.v1", { query: "secret" })).notes).toEqual([]);
    for (const n of NOTES) {
      for (const [action, input] of [["notes.get.v1", { id: n.id }], ["notes.export.v1", { id: n.id }], ["notes.revisions.list.v1", { id: n.id }]] as const) {
        if (ids.includes(n.id)) await use(action, input);
        else await expect(use(action, input), `${action} ${n.id}`).rejects.toThrow(refused("Notes"));
      }
    }
    const open = await use("notes.todos.open.v1", { noteId: "n2" });
    expect(open).toMatchObject({ count: ids.length, notes: ids.length });
    expect(open.todos.map((t: Json) => t.noteId)).toEqual(ids);
    const unchanged = await use("notes.unchanged.v1");
    expect(unchanged.count).toBe(ids.length);
    const rest = [open, unchanged, await use("notes.todos.dated.v1", {}), await use("notes.todos.ticked.v1", {}), await use("notes.about.v1", {}), await use("notes.meeting.find.v1", {})];
    expect(JSON.stringify(rest)).not.toMatch(/secret|"n2"|"bring"|"more":true/i);
    expect((await use("notes.about.v1", {})).sections).toEqual([{ id: "clips", title: "Clips", total: ids.length, notes: NOTES.filter((n) => ids.includes(n.id)) }]);
    await expect(use("notes.trash.list.v1")).rejects.toThrow(refused("Notes"));
    await expect(use("notes.export.all.v1")).rejects.toThrow(refused("Notes"));
  });

  it("looks through all notes for the ones that fit, however few the app asks for", async () => {
    const { use, sent } = gated({ notes: { how: "word", word: "hotel" } });
    expect(titles((await use("notes.list.v1", { limit: 1 })).notes)).toEqual(["Hotel"]);
    expect(sent[0]?.[1]).toMatchObject({ limit: 2000 });
    expect(gated({}).gate.without(sourceApps(uses(ALL.filter((id) => id.startsWith("notes."))))[0] as never, "word")).toEqual(["notes.trash.list.v1", "notes.export.all.v1"]);
  });

  it("never asks for an action the manifest does not name: without the list, to-dos are refused, and picked notes still work", async () => {
    const ids = ["notes.todos.open.v1"];
    const word = gated({ notes: { how: "word", word: "goa" } }, ids);
    await expect(word.use("notes.todos.open.v1")).rejects.toThrow(refused("Notes"));
    expect(word.sent).toEqual([]);
    const picked = gated({ notes: { how: "picked", ids: ["n1"] } }, ids);
    expect((await picked.use("notes.todos.open.v1")).count).toBe(1);
    expect(picked.sent.map(([id]) => id)).toEqual(ids);
  });
});

describe("Board", () => {
  const list = "teamboard.tasks.list.v1";
  const WAYS: Array<[string, SourceChoice, string[], string[]]> = [
    ["mine", { how: "mine" }, ["t1"], ["todo", "doing"]],
    ["a column", { how: "column", id: "todo", name: "Old name" }, ["t1"], ["todo"]],
    ["a column by its name", { how: "column", name: "to DO" }, ["t1"], ["todo"]],
    ["a label", { how: "label", name: "Home" }, ["t1", "t3"], ["todo", "doing"]],
  ];
  it.each(WAYS)("%s", async (_name, choice, ids, columns) => {
    const { use } = gated({ teamboard: choice });
    const out = await use(list);
    expect(out.tasks.map((t: Json) => t.id)).toEqual(ids);
    expect(out.board.columns.map((c: Json) => c.id)).toEqual(columns);
    expect(JSON.stringify([out, await use("teamboard.today.list.v1"), await use("teamboard.work.tasks.v1", {})])).not.toMatch(/secret/i);
    expect((await use("teamboard.work.tasks.v1", {})).total).toBe(ids.length);
    expect((await use(list, { limit: 1 })).tasks).toHaveLength(1);
    expect((await use("teamboard.task.get.v1", { id: "t1" })).title).toBe("Book taxi");
    await expect(use("teamboard.task.get.v1", { id: "t2" })).rejects.toThrow(refused("Board"));
    await expect(use("teamboard.export.v1")).rejects.toThrow(refused("Board"));
    if (choice.how === "mine") expect((await use("teamboard.report.v1")).counts.open).toBe(1);
    else await expect(use("teamboard.report.v1", { assignee: "me" })).rejects.toThrow(refused("Board"));
  });

  it("keeps to the choice when the app asks for something else", async () => {
    const ask = async (choice: SourceChoice, input: object) => (await gated({ teamboard: choice }).use(list, input)).tasks.map((t: Json) => t.id);
    expect(await ask({ how: "mine" }, { assignee: "Sam" })).toEqual([]);
    expect(await ask({ how: "mine" }, { assignee: "asha" })).toEqual(["t1"]);
    expect(await ask({ how: "column", id: "todo", name: "To do" }, { column: "Doing" })).toEqual([]);
    expect(await ask({ how: "label", name: "home" }, { label: "work" })).toEqual([]);
    expect(await ask({ how: "label", name: "home" }, { label: "money" })).toEqual(["t3"]);
    // Another project's board was never part of the choice, whatever its columns are called.
    expect(await ask({ how: "column", id: "todo", name: "To do" }, { project: "Other" })).toEqual(["t1"]);
    await expect(gated({ teamboard: { how: "mine" } }).use("teamboard.report.v1", { assignee: "Sam" })).rejects.toThrow(refused("Board"));
  });

  it("says that a column is gone, not which others there are", async () => {
    const { gate } = gated({});
    const kv = { cap: async () => ({ entries: [{ key: `${SOURCES_PREFIX}teamboard`, value: { how: "column", id: "x", name: "Ideas" } }] }) };
    const gone = gate.use(kv, list, {}, async () => { throw new Error('This board has no column "x". Columns: Secret.'); });
    await expect(gone).rejects.toThrow("The column Ideas is not on the board any more.");
  });
});

describe("Files", () => {
  const choice = { files: { how: "folder", path: "Trip" } };
  it("lists the folder for the workspace folder, and what is in it", async () => {
    const { use, sent } = gated(choice);
    for (const input of [undefined, {}, { path: "" }, { path: "." }, { path: "./" }, { path: "Trip" }, { path: "trip/" }, { path: "\u0054rip//." }]) {
      const out = await use("files.list.v1", input);
      expect(out.path).toBe("Trip");
      expect(out.entries.map((e: Json) => e.name)).toEqual(["Budget.csv", "Photos"]);
    }
    expect((await use("files.list.v1", { path: "Trip\\Photos" })).entries).toHaveLength(1);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the workspace folder as Files itself writes it.
    expect((await use("files.read.v1", { path: "${workspace}/TRIP/Budget.csv" })).path).toBe("Trip/Budget.csv");
    expect(sent.every(([, i]) => i.path === "Trip" || i.path.startsWith("Trip/"))).toBe(true);
  });

  it("refuses every way out of it", async () => {
    const { use, sent } = gated(choice);
    for (const path of ["secret.txt", "Trip/../secret.txt", "Trip/..", "../x", "..", "/etc/passwd", "~/x", "C:\\x", "c:/x", "Trip secret/x.txt", "Trip secret", "Tripsecret/x", "Trip\\..\\secret.txt", "Trip/\0/x", 7, { a: 1 }]) {
      for (const action of ["files.read.v1", "files.list.v1", "files.search.v1", "files.picture.read.v1"]) await expect(use(action, { path, query: "x" }), `${action} ${JSON.stringify(path)}`).rejects.toThrow(refused("Files"));
    }
    // The folder is no file, and a read with no path is not one of the folder.
    for (const path of ["Trip", "", undefined]) await expect(use("files.read.v1", { path })).rejects.toThrow(refused("Files"));
    expect(sent).toEqual([]);
  });

  it("filters what is asked without a path", async () => {
    const { use } = gated(choice);
    const found = await use("files.search.v1", { query: "x" });
    expect(found).toEqual({ results: [{ path: "Trip/x.txt" }], truncated: false });
    expect((await use("files.trash.list.v1")).items.map((i: Json) => i.id)).toEqual(["a"]);
    expect((await use("files.bookmark.list.v1")).bookmarks).toEqual(["Trip/Photos"]);
    expect((await use("files.checkpoint.list.v1")).checkpoints.map((c: Json) => c.id)).toEqual(["1"]);
    await use("files.checkpoint.diff.v1", { id: "1" });
    await expect(use("files.checkpoint.diff.v1", { id: "2" })).rejects.toThrow(refused("Files"));
  });

  it("a folder in a folder is the folder for those above it, and not for its neighbours", async () => {
    const { use } = gated({ files: { how: "folder", path: "Trip/Photos" } });
    expect((await use("files.list.v1", { path: "Trip" })).path).toBe("Trip/Photos");
    await expect(use("files.read.v1", { path: "Trip/Budget.csv" })).rejects.toThrow(refused("Files"));
  });
});

describe("Schedule", () => {
  it.each([["titles", ["Dentist", "A private event"]], ["busy", ["Busy", "Busy"]]])("%s: no notes, people or links in any field", async (how, shown) => {
    const { use } = gated({ schedule: { how } });
    const out = await use("schedule.events.list.v1", {});
    expect(titles(out.events)).toEqual(shown);
    expect(out.events[0]).toMatchObject({ start: EVENT.start, end: EVENT.end, day: EVENT.day });
    const one = await use("schedule.event.get.v1", { id: "e1" });
    expect(one).toMatchObject({ title: shown[0], people: [], notes: "" });
    const text = JSON.stringify([out, one]);
    expect(text).not.toMatch(/secret|yours|meeting|host/i);
    if (how === "busy") expect(text).not.toMatch(/dentist|private/i);
    expect(await use("schedule.time.open.v1", { minutes: 30 })).toEqual({ times: [{ start: "a", end: "b" }] });
    await expect(use("schedule.events.list.v1", { person: "u1" })).rejects.toThrow(refused("Schedule"));
  });
});

// ---- the installed app -----------------------------------------------------------------------------------------------

const HOST = "http://127.0.0.1:7561";
const READS = ["notes.list.v1", "teamboard.tasks.list.v1", "files.list.v1", "capital.expenses.list.v1"];
const page = (script: string, blocks = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Day</title></head><body><main class="page"><p id="out"></p><p id="bad"></p></main>${blocks}<script>
if (false) { ${READS.map((id) => `mini.use("${id}", {});`).join(" ")} }
${script}
</script></body></html>`;
const SHOW = `mini.use("notes.list.v1", { limit: 5 }).then((r) => { document.getElementById("out").textContent = r.notes.map((n) => n.title).join(","); }, (e) => { document.getElementById("bad").textContent = e.message; });`;
function draft(html: string): Draft {
  const app: AppDraft = { html, header: { name: "Day", description: "My day.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} };
  return { ...draftOf("focus"), id: "com.acme.day", name: "Day", app };
}

let win: Window;
let asked: string[];
const kv = new Map<string, Json>();
let deny: (path: string, body: Json) => boolean = () => false;
afterEach(async () => {
  kv.clear();
  deny = () => false;
  onSourcesPackaging(() => ({ offer: false }));
  await win?.happyDOM.close();
});

/** The package's own page in a frame of its own, over a stand-in for Mini. */
async function open(html: string, offer = true) {
  onSourcesPackaging(() => ({ offer }));
  const text = unzipStored(installPackage(draft(html)))["ui/index.html"] ?? "";
  await win?.happyDOM.close();
  win = new Window({ url: `${HOST}/apps/com.acme.day/ui/index.html` });
  asked = [];
  const reload = vi.fn();
  Object.defineProperty(win.location, "reload", { value: reload });
  const answer = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => structuredClone(body) });
  const fetch = async (url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as Json;
    const op = url.replace(/^.*\/api\/v1\//, "");
    if (deny(op, body)) return answer(503, { error: { message: "Mini is busy." } });
    if (op === "actions/invoke") {
      asked.push(body.action);
      return answer(200, { status: "ok", output: ANSWERS[body.action]?.(body.input) });
    }
    if (op === "cap/storage.kv/getPrefix") return answer(200, { entries: [...kv].filter(([k]) => k.startsWith(body.prefix)).map(([key, value]) => ({ key, value })) });
    if (op === "cap/storage.kv/setMany") for (const [k, v] of Object.entries(body.entries)) kv.set(k, v);
    if (op === "cap/storage.kv/deleteMany") for (const k of body.keys) kv.delete(k);
    return answer(200, {});
  };
  const shell = { postMessage: () => {} };
  const scripts = [...text.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "");
  win.document.write(text.replace(/<script>[\s\S]*?<\/script>/g, ""));
  const env = { window: win, document: win.document, parent: shell, addEventListener: win.addEventListener.bind(win), fetch, WebSocket: class { close() {} } };
  new Function(...Object.keys(env), scripts[0] ?? "")(...Object.values(env));
  const mb = (win as unknown as { __mb: Json }).__mb;
  for (const s of scripts.slice(1)) new Function("window", "document", "__mb", "__mbJob", "__mbTool", s)(win, win.document, mb, (win as Json).__mbJob, (win as Json).__mbTool);
  win.dispatchEvent(new win.MessageEvent("message", { source: shell as never, data: { mini: 1, type: "init", hostUrl: HOST, token: "app-token-1", theme: "light", context: { workspace: "w1" } } }));
  const panel = () => win.document.querySelector("[data-mini-sources]") as unknown as HTMLElement | null;
  const all = (q: string) => [...(panel()?.querySelectorAll(q) ?? [])] as unknown as Json[];
  const press = (name: string, person = true) => {
    const b = all("button").find((x) => (x.getAttribute("aria-label") ?? x.textContent) === name);
    if (!b) throw new Error(`No button ${name} in ${all("button").map((x) => x.getAttribute("aria-label") ?? x.textContent).join(" | ")}`);
    const e = new win.MouseEvent("click", { bubbles: true });
    if (person) Object.defineProperty(e, "isTrusted", { value: true });
    b.dispatchEvent(e);
  };
  const choose = (label: string) => {
    const input = all("label").find((l) => l.textContent === label)?.querySelector("input");
    if (!input) throw new Error(`No choice ${label} in ${all("label").map((l) => l.textContent).join(" | ")}`);
    input.checked = input.type === "radio" ? true : !input.checked;
    input.dispatchEvent(new win.Event("change", { bubbles: true }));
  };
  const text2 = (id: string) => win.document.getElementById(id)?.textContent ?? "";
  return { panel, all, press, choose, reload, text: text2, says: () => panel()?.textContent ?? "" };
}
const until = (fn: () => void) => vi.waitFor(fn, { timeout: 3000 });
const saved = (ns: string) => kv.get(SOURCES_PREFIX + ns);

describe("the panel in the installed app", () => {
  it("sits closed at the foot, with one row for each app in plain words", async () => {
    const app = await open(page(SHOW));
    await until(() => expect(app.panel()).not.toBeNull());
    expect(app.panel()?.querySelector("details")?.open).toBe(false);
    expect(app.panel()?.querySelector("summary")?.textContent).toBe("From your other apps Notes, Board, Files, Capital");
    expect(app.all("li .grow").map((r) => r.textContent)).toEqual(["NotesAll your notes.", "BoardEvery task.", "FilesThe workspace folder.", "CapitalExpenses."]);
    expect(app.all("li button").map((b) => b.getAttribute("aria-label"))).toEqual(["Change: Notes", "Change: Board", "Change: Files", "Turn off: Capital"]);
    expect(win.document.body.lastElementChild).toBe(app.panel());
    // Nothing is read for the panel until a row is opened.
    await until(() => expect(app.text("out")).toBe("Goa trip,Secret plan,Hotel"));
    expect(asked).toEqual(["notes.list.v1"]);
  });

  it("pinned only: kept, the app is loaded again, and then shows only those", async () => {
    let app = await open(page(SHOW));
    await until(() => app.press("Change: Notes"));
    expect(win.document.activeElement?.getAttribute("type")).toBe("radio");
    app.choose("Pinned notes only");
    app.press("Save");
    await until(() => expect(app.reload).toHaveBeenCalledTimes(1));
    expect(saved("notes")).toMatchObject({ how: "pinned" });
    app = await open(page(SHOW));
    await until(() => expect(app.text("out")).toBe("Goa trip"));
    await until(() => expect(app.says()).toContain("Kept. The app now reads what you chose."));
    expect(app.panel()?.querySelector("details")?.open).toBe(true);
    expect(win.document.activeElement?.getAttribute("aria-label")).toBe("Change: Notes");
  });

  it("holds for what the app keeps up to date with mini.watch as well", async () => {
    const WATCH = `mini.watch("notes.list.v1", { limit: 5 }, (r, problem) => { document.getElementById("out").textContent = r ? r.notes.map((n) => n.title).join(",") : ""; document.getElementById("bad").textContent = problem; });`;
    kv.set(`${SOURCES_PREFIX}notes`, { how: "pinned" });
    let app = await open(page(WATCH));
    await until(() => expect(app.text("out")).toBe("Goa trip"));
    kv.set(`${SOURCES_PREFIX}notes`, { how: "off" });
    app = await open(page(WATCH));
    await until(() => expect(app.text("bad")).toBe("Notes is switched off for this app."));
    expect(asked).toEqual([]);
  });

  it("off is one press back to what there was, no more", async () => {
    kv.set(`${SOURCES_PREFIX}notes`, { how: "pinned" });
    let app = await open(page(SHOW));
    await until(() => app.press("Change: Notes"));
    app.choose("Don't use Notes");
    app.press("Save");
    await until(() => expect(app.reload).toHaveBeenCalled());
    app = await open(page(SHOW));
    await until(() => expect(app.text("bad")).toBe("Notes is switched off for this app."));
    await until(() => expect(app.says()).toContain("Notes (off)"));
    expect(asked).toEqual([]);
    app.press("Turn on: Notes");
    await until(() => expect(app.reload).toHaveBeenCalled());
    expect(saved("notes")).toMatchObject({ how: "pinned" });
    app.press("Turn off: Capital");
    await until(() => expect(saved("capital")).toMatchObject({ how: "off" }));
  });

  it("a word, notes picked from a list, a column, a label and a folder", async () => {
    const app = await open(page(SHOW));
    await until(() => app.press("Change: Notes"));
    app.choose("Notes with a word or #tag");
    app.press("Save");
    expect(app.all('[role="alert"]')[0]?.textContent).toBe("Type a word or a #tag first.");
    expect(app.reload).not.toHaveBeenCalled();
    app.all('input[type="text"]')[0].value = " #travel ";
    app.press("Save");
    await until(() => expect(saved("notes")).toMatchObject({ how: "word", word: "#travel" }));

    app.press("Change: Notes");
    app.choose("Only the notes you pick");
    await until(() => app.choose("Hotel"));
    const search = app.all('input[type="search"]')[0];
    search.value = "goa";
    search.dispatchEvent(new win.Event("input"));
    expect(app.all('[role="group"] label').map((l) => l.textContent)).toEqual(["Goa trip"]);
    app.press("Save");
    await until(() => expect(saved("notes")).toMatchObject({ how: "picked", ids: ["n3"] }));
    expect(app.says()).toContain("1 note you picked.");

    app.press("Change: Board");
    app.choose("One column");
    await until(() => expect(app.all("option").map((o) => o.textContent)).toEqual(["To do", "Doing"]));
    const select = app.all("select")[0];
    select.selectedIndex = 1;
    select.dispatchEvent(new win.Event("change"));
    app.press("Save");
    await until(() => expect(saved("teamboard")).toMatchObject({ how: "column", id: "doing", name: "Doing" }));
    app.press("Change: Board");
    app.choose("One label");
    await until(() => expect(app.all("option").map((o) => o.textContent?.toLowerCase())).toEqual(["home", "money", "work"]));

    app.press("Change: Files");
    app.choose("One folder");
    await until(() => app.press("Trip"));
    await until(() => app.press("Photos"));
    await until(() => expect(app.says()).toContain("Trip / Photos"));
    app.press("Up one folder");
    await until(() => app.press("Photos"));
    await until(() => expect(app.says()).toContain("No folders in here."));
    app.press("Save");
    await until(() => expect(saved("files")).toMatchObject({ how: "folder", path: "Trip/Photos" }));
    // On a team's board the choice of the person's own tasks stays.
    app.press("Change: Board");
    expect(app.says()).toContain("Only your tasks");
    expect(new Set(asked)).toEqual(new Set(["notes.list.v1", "teamboard.tasks.list.v1", "files.list.v1"]));
  });

  it("a folder that is gone is looked for from the workspace folder", async () => {
    kv.set(`${SOURCES_PREFIX}files`, { how: "folder", path: "Old" });
    deny = (op, body) => op === "actions/invoke" && body.input.path === "Old";
    const app = await open(page(SHOW));
    await until(() => app.press("Change: Files"));
    await until(() => expect(app.says()).toContain("Open a folder to choose it."));
    app.press("Save");
    expect(app.all('[role="alert"]')[0]?.textContent).toBe("Open the folder you want first.");
  });

  it("offers only what the app's own reads can do, types what it cannot list, and says what the app then goes without", async () => {
    const only = (ids: string[]) => page("").replace(/if \(false\) \{.*\}/, `if (false) { ${ids.map((id) => `mini.use("${id}", {});`).join(" ")} }`);
    let app = await open(only(["notes.todos.open.v1", "files.read.v1", "teamboard.report.v1"]));
    await until(() => expect(app.all("li button").map((b) => b.getAttribute("aria-label"))).toEqual(["Turn off: Notes", "Change: Files", "Change: Board"]));
    app.press("Change: Files");
    app.choose("One folder");
    const field = app.all('input[type="text"]')[0];
    field.value = "../x";
    app.press("Save");
    expect(app.all('[role="alert"]')[0]?.textContent).toContain("inside the workspace folder");
    field.value = "Trip/ Photos/".replace(" ", "");
    app.press("Save");
    await until(() => expect(saved("files")).toMatchObject({ path: "Trip/Photos" }));
    app.press("Change: Board");
    expect(app.all("label").map((l) => l.textContent)).toEqual(["Every task", "Only your tasks", "Don't use Board"]);
    expect(asked).toEqual([]);
    app = await open(only(["teamboard.tasks.list.v1", "teamboard.report.v1"]));
    await until(() => app.press("Change: Board"));
    app.choose("One column");
    expect(app.says()).toContain("This app then goes without: Report.");
  });

  it("Escape and Cancel change nothing; a press the app's script makes does nothing", async () => {
    const app = await open(page(SHOW));
    await until(() => expect(app.panel()).not.toBeNull());
    app.press("Turn off: Capital", false);
    app.press("Change: Notes");
    app.choose("Pinned notes only");
    app.press("Save", false);
    app.all("fieldset")[0].dispatchEvent(new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(app.all("fieldset")).toEqual([]);
    expect(win.document.activeElement?.getAttribute("aria-label")).toBe("Change: Notes");
    await new Promise((r) => setTimeout(r, 20));
    expect([...kv.keys()].filter((k) => k.startsWith(SOURCES_PREFIX))).toEqual([]);
    expect(app.reload).not.toHaveBeenCalled();
  });

  it("says so when a choice is not kept, and keeps the one there was", async () => {
    const app = await open(page(SHOW));
    await until(() => expect(app.panel()).not.toBeNull());
    deny = (op, body) => op.endsWith("setMany") && JSON.stringify(body).includes(SOURCES_PREFIX);
    app.press("Turn off: Capital");
    await until(() => expect(app.says()).toContain("That was not kept. Mini is busy."));
    expect(app.says()).toContain("Expenses.");
    expect(app.reload).not.toHaveBeenCalled();
  });

  it("reads nothing while Mini does not say what was chosen", async () => {
    deny = (op, body) => op.endsWith("getPrefix") && body.prefix === SOURCES_PREFIX;
    const app = await open(page(SHOW));
    await until(() => expect(app.text("bad")).toBe("Mini could not read what you chose for Notes, so nothing was read from it."));
    await until(() => expect(app.says()).toContain("nothing is read from it now"));
    expect(asked).toEqual([]);
  });

  it("comes after the panel of the jobs, and comes back when the app draws its whole page anew", async () => {
    const job = '<script type="text/mini-job" id="sum" data-title="Sum up" data-daily="08:30">const r = await mini.use("notes.list.v1", {}); return r.notes.length + " notes";</script>';
    const app = await open(page(SHOW, job));
    await until(() => expect(app.panel()?.previousElementSibling?.hasAttribute("data-mini-jobs")).toBe(true));
    const panel = app.panel();
    panel?.remove();
    await until(() => expect(app.panel()).toBe(panel));
  });
});

describe("with the switch off", () => {
  it("shows no panel, and one with a choice keeps it, enforced and to be changed", async () => {
    let app = await open(page(SHOW), false);
    await until(() => expect(app.text("out")).toBe("Goa trip,Secret plan,Hotel"));
    await new Promise((r) => setTimeout(r, 30));
    expect(app.panel()).toBeNull();
    kv.set(`${SOURCES_PREFIX}notes`, { how: "pinned" });
    app = await open(page(SHOW), false);
    await until(() => expect(app.text("out")).toBe("Goa trip"));
    await until(() => expect(app.says()).toContain("Pinned notes only."));
  });

  it("an app that reads from no other gets none of it, and the preview never does", () => {
    onSourcesPackaging(() => ({ offer: true }));
    const plain = draft('<!doctype html><html><head><title>x</title></head><body><script>document.title = "y";</script></body></html>');
    expect(unzipStored(installPackage(plain))["ui/index.html"]).not.toContain("data-mini-sources");
    expect((draftToManifest(plain) as Json).capabilities).toEqual([]);
    expect(buildAppDoc(page(SHOW), { surfaces: surfacesOf(page(SHOW)) } as never)).not.toContain("data-mini-sources");
    // An app that saves nothing itself has the storage for the choice.
    expect((draftToManifest(draft(page(SHOW))) as Json).capabilities.map((c: Json) => c.id)).toEqual(["storage.kv", "actions.invoke"]);
  });
});

describe("the app's own code", () => {
  it("cannot name the key: localStorage, mini.table and what the runtime leaves on the page do not lead there", async () => {
    kv.set(`${SOURCES_PREFIX}notes`, { how: "off" });
    const app = await open(page(`
      const key = "${SOURCES_PREFIX}notes", all = { how: "all" };
      const seen = [localStorage.getItem(key), Object.keys(localStorage).length];
      localStorage.setItem(key, JSON.stringify(all));
      localStorage.removeItem("../" + key);
      const q = __mb.saving.queue;
      q.put(key, all); q.drop(key); q.put({ startsWith: () => false, toString: () => key }, all);
      const table = mini.table("${"things"}");
      try { table.restore({ id: "../../" + key, name: "x" }); } catch {}
      try { mini.table(key).add({ name: "x" }); } catch {}
      let host = null;
      __mb.plug((h) => { host = h; return {}; });
      __mb.gate((h, id, input, ask) => ask(id, input));
      __mb.start(() => {});
      __mb.kv({ cap: async () => ({}) });
      setTimeout(() => { document.getElementById("out").textContent = JSON.stringify([seen, host === null]); __mb.flush().then(() => { ${SHOW} }); }, 20);
    `, '<script type="application/json" data-mini-tables>{"things":{"one":"thing","title":"name","fields":{"name":"text!"}}}</script>'));
    await until(() => expect(app.text("bad")).toBe("Notes is switched off for this app."));
    expect(app.text("out")).toBe('[[null,0],true]');
    expect(saved("notes")).toEqual({ how: "off" });
    expect([...kv.keys()].filter((k) => !/^(?:ls:|tb:|mb:reads:notes$)/.test(k))).toEqual([]);
    expect(asked).toEqual([]);
  });
});

describe("in the worker", () => {
  const job = `<script type="text/mini-job" id="sum" data-title="Sum up" data-daily="08:30">const r = await mini.use("notes.list.v1", { total: true }); return r.notes.map((n) => n.title).join(", ") + " of " + r.total;</script>`;
  const tool = `<script type="text/mini-tool" id="titles" data-title="Titles">const r = await mini.use("notes.list.v1", {}); return { titles: r.notes.map((n) => n.title) };</script>`;
  const table = () => new Function((unzipStored(installPackage(draft(page("", job + tool))))["worker.js"] ?? "").replace(/^export default /m, "return "))() as Record<string, (input: unknown, ctx: unknown) => Promise<Json>>;
  const ctx = (choice?: unknown, broken = false) => ({
    cap: async (_c: string, op: string, args: Json) => {
      if (broken && args.prefix === SOURCES_PREFIX) throw new Error("offline");
      if (op === "getPrefix") return { entries: args.prefix === SOURCES_PREFIX && choice ? [{ key: `${SOURCES_PREFIX}notes`, value: choice }] : [] };
      return {};
    },
    invoke: vi.fn(async (action: string, input: unknown) => ANSWERS[action]?.(input)),
  });
  const run = "com.acme.day.job-sum.v1", titlesTool = "com.acme.day.titles.v1";

  it.each([true, false])("a job and a tool keep to the choice (switch %s)", async (offer) => {
    onSourcesPackaging(() => ({ offer }));
    const t = table();
    expect(await t[run]?.({}, ctx())).toEqual({ ok: true, text: "Goa trip, Secret plan, Hotel of 3" });
    expect(await t[run]?.({}, ctx({ how: "pinned" }))).toEqual({ ok: true, text: "Goa trip of 1" });
    expect(await t[titlesTool]?.({}, ctx({ how: "picked", ids: ["n3"] }))).toEqual({ titles: ["Hotel"] });
    const off = ctx({ how: "off" });
    await expect(t[run]?.({}, off)).rejects.toThrow("Notes is switched off for this app.");
    await expect(t[titlesTool]?.({}, off)).rejects.toThrow("Notes is switched off for this app.");
    expect(off.invoke).not.toHaveBeenCalled();
    // At its time it is no fault of the job, five of which would have Mini pause the others too.
    expect(await t[run]?.({ why: "time" }, off)).toEqual({ ok: false, text: "Notes is switched off for this app." });
    const lost = ctx(undefined, true);
    await expect(t[run]?.({ why: "time" }, lost)).rejects.toThrow("Mini could not read what you chose for Notes");
    expect(lost.invoke).not.toHaveBeenCalled();
  });
});
