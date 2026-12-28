// What a row of Mini's sidebar becomes on a board (things.ts `thingOfRow`), held to how each app writes its rows and reads the params
// that open one; and the other ways in (thingsIn.ts): links to items, and tasks asked of their Board before they go down.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { itemLink } from "@mini/types/itemLink";
import { ICONS } from "@mini/kit";
import { readInvite } from "../../creative/src/invite";
import { sessionRows } from "../../creative/src/sideSessions";
import { fileRows } from "../../editor/src/openRows";
import { PLACE_PREFIX, placeParams, shownPlace } from "../../files/src/openPlaces";
import { openRequest } from "../../moldable/src/openPages";
import { newId, sidebarEntries as noteRows, type Note } from "../../notes/src/core";
import { ALL_NOTES_ROW } from "../../notes/src/openRow";
import { DRAFT_ROW, rowId } from "../../recipes/src/sidebar";
import { ROW as TABLE_ROW } from "../../tables/src/rows";
import { OPEN as OPEN_TASK } from "../../teamboard/src/openTasks";
import { chatEntries } from "../../agent/src/ui/sidebar";
import { boardRows } from "../src/boards";
import { openThing, readThing, splitThings, thingFace, thingIcon, thingKey, thingName, thingOf, thingOfRow, thingWords, wentPlain, type Thing } from "../src/things";
import { addedWords, linkedThings, rowsWanted, rowThings, settleThings } from "../src/thingsIn";
import { wholeBoardOf } from "../src/links";
import type { BoxShape, DocOp, ShapeId } from "../src/model";

vi.stubGlobal("Path2D", class {});
// Their real code too, but not for this app's typecheck: they reach files only their own app has the types of.
const { projectOfRow, rowOf: builderRow } = (await import(/* @vite-ignore */ `../../builder/src/core/${"sideRows"}`)) as { projectOfRow: (id: unknown) => string | null; rowOf: (project: string) => string };
const { projectParam } = (await import(/* @vite-ignore */ `../../builder/src/core/${"handoff"}`)) as { projectParam: (params: unknown) => string | null };
const { openRowId } = (await import(/* @vite-ignore */ `../../reader/src/${"openPdfs"}`)) as { openRowId: (path: string) => string };
const row = (app: string, id: string, kind = "item", title = "Plan") => thingOfRow({ appId: `dev.mini.${app}`, id, kind, title });
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const opens = (t: Thing | null) => { const { app, params } = openThing(must(t), null); return [app.replace("dev.mini.", ""), params]; };
const src = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

describe("a row that names a live thing", () => {
  it("is that thing: a task, a note, a file", () => {
    expect(row("teamboard", "tsk_1", "task")).toEqual({ kind: "task", id: "tsk_1", title: "Plan" });
    expect(row("teamboard", `${OPEN_TASK}tsk_1`)).toEqual({ kind: "task", id: "tsk_1", title: "Plan" });
    const note: Note = { id: newId(), text: "Plan\nWords", pinned: true, createdAt: 1, updatedAt: 1 } as Note, [first] = noteRows([note]);
    expect(row("notes", must(first).id)).toEqual({ kind: "note", id: note.id, title: "Plan" });
    const file = must(shownPlace({ file: "Launch/plan.md", folder: "Launch", settled: true }));
    expect(row("files", PLACE_PREFIX + file.key, "item", file.title)).toEqual({ kind: "file", path: "Launch/plan.md", title: "plan.md" });
    expect(row("tables", `${TABLE_ROW}Launch/budget.csv`)).toMatchObject({ kind: "file", path: "Launch/budget.csv" });
    // An open PDF, and a pinned one, whose row is its path alone.
    expect([row("reader", openRowId("papers/a.pdf")), row("reader", "papers/a.pdf")].map((t) => t && thingKey(t))).toEqual(Array(2).fill(thingKey({ kind: "file", path: "papers/a.pdf", title: "x" })));
    const [open] = fileRows([], [{ path: "src/main.ts", name: "main.ts", dirty: false }], null, "e");
    expect(row("editor", must(open).id)).toMatchObject({ kind: "file", path: "src/main.ts" });
  });
});

describe("any other row", () => {
  it("is an item that its app opens by the params that app reads", () => {
    const [chat] = chatEntries([{ id: "c_1", title: "Plan the launch", updatedAt: 1, createdAt: 1 }] as never);
    expect(opens(row("agent", must(chat).id, must(chat).kind))).toEqual(["agent", { conversationId: "c_1" }]);
    const [session] = sessionRows({ now: [{ session: "c1abc", title: "Ideas", kind: "brainstorm", at: 1 }], next: [], earlier: [] } as never, null, "me");
    const creative = opens(row("creative", must(session).id));
    expect(creative).toEqual(["creative", { session: "c1abc" }]);
    // With the id alone Creative goes by its own list, so the card never renames a session.
    expect(readInvite(creative[1])).toEqual({ session: "c1abc", place: null });
    const app = opens(row("builder", builderRow("prj1")));
    expect([app, projectParam(app[1]), projectOfRow(builderRow("prj1"))]).toEqual([["builder", { project: "prj1" }], "prj1", "prj1"]);
    const folder = must(shownPlace({ file: null, folder: "Launch/art", settled: true }));
    expect(opens(row("files", PLACE_PREFIX + folder.key))).toEqual(["files", placeParams(folder.key)]);
    expect(["page:p_1", "file:src/a.ts", "play"].map((id) => openRequest(opens(row("moldable", id))[1]))).toEqual([{ page: "p_1" }, { file: "src/a.ts" }, { play: true }]);
    expect([rowId("r1"), `${DRAFT_ROW}d1`].map((id) => opens(row("recipes", id))[1])).toEqual([{ recipeId: "r1" }, { draft: "d1" }]);
    expect(opens(row("terminal", "s_1", "session"))).toEqual(["terminal", { sessionId: "s_1" }]);
    for (const [path, reads] of [["agent/src/core/launch.ts", "conversationId"], ["recipes/src/ui/App.tsx", "params.recipeId"], ["terminal/src/App.tsx", "params.sessionId"]]) expect(src(must(path)), path).toContain(must(reads));
  });
  it("is another board, or the place's own, as Canvas itself is asked for one", () => {
    const rows = boardRows({ have: [], shared: { key: "p:ws_1", title: "My space", subtitle: "" }, team: { boards: [{ id: "canvas.team.a1", title: "Team" }], canWrite: true }, pins: [], boards: [{ id: "canvas.copy.b1", title: "Mine", at: 1 }], open: null, me: "v" });
    expect(rows.map((r) => wholeBoardOf(opens(row("canvas", r.id))[1]))).toEqual([null, "canvas.team.a1", "canvas.copy.b1"]);
  });
  it("opens the app alone when its app has no way in for others", () => {
    expect(opens(row("notes", ALL_NOTES_ROW.id))).toEqual(["notes", {}]);
    expect(openThing(must(thingOfRow({ appId: "com.acme.crm", id: "deal-4", kind: "item", title: "Acme" })), null)).toEqual({ app: "com.acme.crm", view: "main", params: {} });
  });
  it("is nothing for a page, a run, a row that repeats another, or one that does not read", () => {
    expect([row("browser", "t1", "tab"), thingOfRow({ appId: "dev.mini.browser", id: "t1", kind: "item", title: "x", url: "https://a.example/" }), row("agent", "run:1", "run"), row("agent", "found:c:x"), row("terminal", "pty:4", "session"),
      thingOfRow({ appId: "Not an app", id: "x", kind: "item", title: "x" }), row("agent", "a\nb", "chat"), row("agent", "", "chat")]).toEqual(Array(8).fill(null));
    expect(row("files", "open:../secret.txt")).toMatchObject({ kind: "item" });
  });
});

describe("the card of an item", () => {
  const ITEM = must(row("recipes", "recipe:r_1", "item", "Plan the launch")), CRM: Thing = { kind: "item", app: "com.acme.big-crm", id: "d", title: "Acme" };
  it("says its app and what it is, with that app's icon, and nothing about how it is now", () => {
    expect(thingFace(ITEM)).toEqual({ title: "Plan the launch", line: "Recipe", icon: thingIcon(ITEM), app: "Recipes", gone: false });
    expect(thingName(ITEM)).toBe("Recipe: Plan the launch, in Recipes");
    expect([thingWords(CRM), thingIcon(CRM)]).toMatchObject([{ word: "Item", appName: "Big crm" }, "grid"]);
    for (const app of ["agent", "builder", "canvas", "creative", "files", "moldable", "recipes", "terminal", "schedule"]) expect(ICONS, app).toHaveProperty(thingIcon(must(row(app, "x"))));
  });
  it("upgrades legacy Agent, Builder, and Creative item cards to live kinds, but not a team's shared one", () => {
    const was = { kind: "item", app: "dev.mini.agent", id: "c_1", title: "Plan the launch" };
    expect(readThing(was)).toEqual({ kind: "work", id: "c_1", title: "Plan the launch" });
    expect(readThing({ ...was, shared: true })).toEqual({ ...was, shared: true });
    expect(readThing({ kind: "item", app: "dev.mini.builder", id: "app:prj_1", title: "Tracker" })).toEqual({ kind: "app", id: "prj_1", title: "Tracker" });
    expect(readThing({ kind: "item", app: "dev.mini.creative", id: "s_1", title: "Kickoff" })).toEqual({ kind: "session", id: "s_1", title: "Kickoff" });
  });
  it("is read strictly", () => {
    expect(readThing({ ...ITEM, later: 1 })).toEqual(ITEM);
    expect(readThing({ ...ITEM, shared: true })).toEqual({ ...ITEM, shared: true });
    for (const bad of [{ app: "core" }, { app: 4 }, { app: "https://x.example" }, { id: "" }, { id: "x".repeat(201) }, { shared: "yes" }, { title: "" }]) expect(readThing({ ...ITEM, ...bad }), JSON.stringify(bad)).toBeNull();
  });
  it("never goes on a board other people can open", () => {
    const shape = { kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 1, h: 1, rot: 0, fill: "neutral", stroke: "neutral", text: "Plan the launch", thing: ITEM } as BoxShape, here = { workspace: "ws_1" };
    const ops: DocOp[] = [{ op: "create", id: "c:1" as ShapeId, shape }];
    expect(splitThings(ops, here)[0]).not.toHaveProperty("shape.thing");
    expect(splitThings(ops, null)).toBe(ops);
    expect([thingOf(shape, true), thingOf(shape, false)]).toEqual([null, ITEM]);
    expect(wentPlain([shape], here)).toContain("Only tasks and records from your team's apps can stay live on a shared board");
  });
});

describe("a copied link to an item", () => {
  const here = { workspace: "acc_1/ws_1", project: "prj_1" };
  const link = (app: string, key: string, o: { workspace?: string; project?: string } = {}) => must(itemLink({ app: `dev.mini.${app}`, key, workspace: "ws_1", project: "prj_1", ...o }));
  const read = (text: string, shared = false) => linkedThings(text, { here, shared, board: (key) => (key === "canvas.team.a1" ? "Roadmap" : undefined) });
  it("becomes the task, or an item opened by its key", () => {
    expect(read(link("teamboard", "task:tsk_1"))).toEqual([{ kind: "task", id: "tsk_1", title: "A task in Board", place: here }]);
    expect(read(`${link("notes", "n_1")}\n${link("canvas", "canvas.team.a1")}\n`)).toEqual([
      { kind: "item", app: "dev.mini.notes", id: "n_1", shared: true, title: "A note in Notes", place: here }, { kind: "item", app: "dev.mini.canvas", id: "canvas.team.a1", shared: true, title: "Roadmap", place: here }]);
    // A task of another project here: Board opens it there.
    expect(read(link("teamboard", "task:tsk_1", { project: "prj_2" }))).toEqual([{ kind: "item", app: "dev.mini.teamboard", id: "task:tsk_1", shared: true, title: "A task in Board", place: { workspace: here.workspace, project: "prj_2" } }]);
  });
  it("is one of this workspace, alone on its line, and on a shared board only its own tasks", () => {
    for (const text of ["", "https://a.example/", link("notes", "n_1", { workspace: "ws_2" }), `See ${link("notes", "n_1")}`, `${link("notes", "n_1")}\nand this`, "mini://open?app=dev.mini.canvas&go=ab:1", "mini://settings", Array(21).fill(link("notes", "n_1")).join("\n")]) expect(read(text), text.slice(0, 50)).toBeNull();
    expect(read(`${link("notes", "n_1")}\n${link("notes", "n_1")}`)).toHaveLength(1);
    expect([read(link("teamboard", "task:tsk_1"), true)?.length, read(link("notes", "n_1"), true), read(link("teamboard", "task:tsk_1", { project: "prj_2" }), true)]).toEqual([1, null, null]);
  });
});

describe("tasks, before they go down", () => {
  const TASK: Thing = { kind: "task", id: "t1", title: "Old" }, OTHER: Thing = { kind: "task", id: "t9", title: "Elsewhere" }, NOTE: Thing = { kind: "note", id: "n", title: "Plan" };
  const board = { board: { columns: [{ id: "a", name: "A" }] }, tasks: [{ id: "t1", title: "Fix\nlogin", columnId: "a" }] };
  const settle = (things: Thing[], o: { shared?: boolean; team?: boolean; ask?: () => Promise<unknown> } = {}) => settleThings(things, { shared: false, team: true, ask: async () => board, ...o });
  it("get the name the Board has; nothing is asked without one", async () => {
    expect(await settle([TASK, NOTE])).toEqual({ things: [{ ...TASK, title: "Fix login" }, NOTE] });
    const ask = vi.fn();
    expect(await settle([NOTE], { ask })).toEqual({ things: [NOTE] });
    expect(ask).not.toHaveBeenCalled();
  });
  it("of another project open there from the person's own board, and do not go on a shared one", async () => {
    expect(await settle([OTHER])).toEqual({ things: [{ kind: "item", app: "dev.mini.teamboard", id: "task:t9", shared: true, title: "Elsewhere" }] });
    expect(await settle([OTHER], { team: false })).toEqual({ things: [OTHER] });
    expect(await settle([OTHER], { shared: true })).toEqual({ why: "Only tasks from this board's own Board can go on a board other people can open." });
    expect(await settle([OTHER, TASK], { shared: true })).toMatchObject({ things: [{ id: "t1" }] });
  });
  it("that a long Board's list left out do not go on a shared board, where not everyone may read their names", async () => {
    const ask = async () => ({ ...board, tasks: Array.from({ length: 500 }, (_, i) => ({ id: `t${i + 100}`, title: "Task", columnId: "a" })) });
    expect(await settle([OTHER], { ask })).toEqual({ things: [OTHER] });
    expect(await settle([OTHER, NOTE], { ask, shared: true })).toEqual({ things: [NOTE] });
    expect(await settle([OTHER], { ask, shared: true })).toEqual({ why: "Board has more tasks than Canvas can look through, so it could not tell that this one is from here. Nothing was added." });
  });
  it("go down as they are when the Board cannot be read, but not on a shared board", async () => {
    const ask = async () => { throw new Error("away"); };
    expect(await settle([OTHER], { ask })).toEqual({ things: [OTHER] });
    expect(await settle([OTHER], { ask, shared: true })).toEqual({ why: "Board can't be read now, so nothing was added. Try again in a moment." });
  });
  it("and what a board takes from the sidebar", () => {
    expect([rowsWanted(false), rowsWanted(true)]).toEqual(["any", ["dev.mini.teamboard"]]);
    expect(rowThings([{ app: "dev.mini.agent", id: "c", kind: "chat", title: "Plan" }, { app: "dev.mini.agent", id: "found:c:1", kind: "item", title: "x" }], { workspace: "w" })).toEqual([{ kind: "work", id: "c", title: "Plan", place: { workspace: "w" } }]);
    expect([addedWords([NOTE]), addedWords([NOTE, TASK])]).toEqual(["Note added to the board.", "2 cards added to the board."]);
  });
});
