// The omni-search providers: notes, files, board tasks, recipes and bots, each from its app's read-only action.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BOT_PICTURE_ACTION, type ActionInfo, type InvokeRequest, type InvokeResponse } from "@mini/types";
import { botPictures, clearBotPictures, loadBotPictures } from "./botPictures";
import { EDITOR_APP, botTriggerInput, crossSearch, hitTarget, hitsFromBookmarks, hitsFromBots, hitsFromFiles, hitsFromNotes, hitsFromFoundRecipes, hitsFromRecipes, hitsFromTasks, unmarked, type CrossHit } from "./crossSearch";

const act = (id: string, appId: string, sideEffect = "none", input: unknown = {}): ActionInfo => ({ id, appId, appName: appId, title: id, sideEffect, input } as unknown as ActionInfo);
const ok = (output: unknown): InvokeResponse => ({ status: "ok", output, invocation: "i" });

const OUT: Record<string, unknown> = {
  "notes.search.v1": { notes: [{ id: "n1", title: "Roadmap ideas", text: "Roadmap ideas\nship the palette", snippet: "ship the palette" }, { id: "n2", text: "\nUntitled thoughts on the roadmap" }, { title: "no id" }] },
  "files.search.v1": { results: [{ path: "docs/roadmap.md", kind: "file", size: 10, match: "text", line: 12, snippet: "## Roadmap" }, { path: "roadmap", kind: "dir", match: "name" }, { path: "ROADMAP.txt", kind: "file", match: "name" }] },
  "teamboard.tasks.list.v1": { tasks: [{ id: "T-1", title: "Write the roadmap", column: "Doing", assignee: "sam", due: "2026-04-01", notes: "for the launch" }, { id: "T-2", title: "Review" }] },
  "recipes.list.v1": { recipes: [{ id: "r1", title: "Roadmap digest", description: "Summarise the roadmap weekly", category: "productivity" }, { id: "r2", title: "Backup", description: "Copy files", category: "ops" }] },
  "agent.bots.list.v1": { bots: [
    { id: "b1", title: "Roadmap bot", role: "researcher", mode: "auto", enabled: true, paused: false, circuitState: "closed", deadLetterCount: 0 },
    { id: "b2", title: "Roadmap nagger", role: "pm", mode: "ask", enabled: true, paused: true, circuitState: "closed", deadLetterCount: 2 },
    { id: "b3", title: "Other", role: "ops", mode: "auto", enabled: true },
  ] },
};
const ALL = [act("notes.search.v1", "dev.mini.notes"), act("files.search.v1", "dev.mini.files"), act("teamboard.tasks.list.v1", "dev.mini.teamboard"), act("recipes.list.v1", "dev.mini.recipes"), act("agent.bots.list.v1", "dev.mini.agent")];

describe("providers", () => {
  it("shape notes: title or first line, the snippet below, the body kept for filtering", () => {
    const hits = hitsFromNotes(OUT["notes.search.v1"], "roadmap", "dev.mini.notes");
    expect(hits).toHaveLength(2);
    expect(hits[0]).toEqual({ id: "note:dev.mini.notes:n1", kind: "note", title: "Roadmap ideas", sub: "ship the palette", appId: "dev.mini.notes", ref: "n1", hay: "Roadmap ideas ship the palette" });
    expect(hits[1]).toMatchObject({ title: "Untitled thoughts on the roadmap", sub: "Note", ref: "n2" });
    expect(hitsFromNotes({ notes: "nope" }, "x", "a")).toEqual([]);
  });
  it("shape files: name, folder and snippet, the line when there is one, folders left out", () => {
    const hits = hitsFromFiles(OUT["files.search.v1"], "roadmap", "dev.mini.files");
    expect(hits.map((h) => h.title)).toEqual(["roadmap.md", "ROADMAP.txt"]);
    expect(hits[0]).toMatchObject({ id: "file:dev.mini.files:docs/roadmap.md", kind: "file", sub: "docs · ## Roadmap", ref: "docs/roadmap.md", line: 12 });
    expect(hits[1]).toMatchObject({ sub: "File", ref: "ROADMAP.txt" });
    expect(hits[1]).not.toHaveProperty("line");
    // The `matches` name is read too.
    expect(hitsFromFiles({ matches: [{ path: "a/b.ts" }] }, "b", "f")[0]).toMatchObject({ title: "b.ts", sub: "a" });
  });
  it("shape board tasks with column, assignee and due date", () => {
    const hits = hitsFromTasks(OUT["teamboard.tasks.list.v1"], "roadmap", "dev.mini.teamboard");
    expect(hits[0]).toMatchObject({ id: "task:dev.mini.teamboard:T-1", kind: "task", title: "Write the roadmap", sub: expect.stringMatching(/^Doing · sam · Due (?!2026-)/), ref: "T-1", hay: "for the launch" });
    expect(hits[1]).toMatchObject({ title: "Review", sub: "Board task" });
  });
  it("carry what decides the actions that fit a thing, only when its app says it", () => {
    const board = { columns: [{ id: "a", name: "To do" }, { id: "b", name: "Done" }], doneColumn: "b", readOnly: true };
    expect(hitsFromTasks({ board, tasks: [{ id: "T", title: "x", column: "To do", columnId: "a", due: "" }] }, "x", "t")[0]?.facts)
      .toEqual({ column: "a", due: null, columns: board.columns, reviewed: "b", readOnly: true });
    expect(hitsFromTasks(OUT["teamboard.tasks.list.v1"], "roadmap", "t")[0]).not.toHaveProperty("facts");
    // The cards a new board starts with are not the person's own.
    expect(hitsFromTasks({ board, tasks: [{ id: "S", title: "Hand a task to the Agent", columnId: "a", starter: true }] }, "agent", "t")).toEqual([]);
    expect(hitsFromNotes({ notes: [{ id: "n", title: "x", pinned: true }] }, "x", "n")[0]?.facts).toEqual({ pinned: true });
    expect(hitsFromBookmarks({ bookmarks: [{ id: "1", title: "x", url: "https://a.dev", private: true }, { id: "2", title: "x", url: "https://b.dev" }] }, "x", "b").map((h) => h.facts)).toEqual([{ private: true }, undefined]);
    // A recipe with a part for the agent, a box to fill or a step that asks first is opened, not run.
    const steps = [{ action: "a.b.v1" }];
    const runs = (over: object) => hitsFromRecipes({ recipes: [{ id: "r", title: "x", steps, inputs: [], prompt: "", ...over }] }, "x", "r")[0]?.facts?.runs ?? false;
    expect([runs({}), runs({ inputs: [{ required: true, default: "d" }] })]).toEqual([true, true]);
    expect([runs({ steps: [] }), runs({ prompt: "Go" }), runs({ steps: [{ ask: true }] }), runs({ steps: [{ action: "recipes.question.v1" }] }), runs({ inputs: [{ required: true }] })]).toEqual([false, false, false, false, false]);
  });
  it("filters recipes itself (the list action returns every recipe)", () => {
    const hits = hitsFromRecipes(OUT["recipes.list.v1"], "roadmap", "dev.mini.recipes");
    expect(hits).toEqual([{ id: "recipe:dev.mini.recipes:r1", kind: "recipe", title: "Roadmap digest", sub: "Summarise the roadmap weekly", appId: "dev.mini.recipes", ref: "r1" }]);
    expect(hitsFromRecipes(OUT["recipes.list.v1"], "ops", "r").map((h) => h.ref)).toEqual(["r2"]);
  });
  it("take the recipes Recipes found by other words as they are, and leave out one that fits only in part", () => {
    const out = { recipes: [{ id: "backup-notes", title: "Back up my notes to a folder", description: "Saves them.", match: "all", runsAsIs: true }, { id: "tidy", title: "Tidy a folder", description: "", match: "all" }, { id: "x", title: "Else", match: "some" }] };
    expect(hitsFromFoundRecipes(out, "export notes", "dev.mini.recipes")).toEqual([
      { id: "recipe:dev.mini.recipes:backup-notes", kind: "recipe", title: "Back up my notes to a folder", sub: "Saves them.", appId: "dev.mini.recipes", ref: "backup-notes", facts: { runs: true } },
      { id: "recipe:dev.mini.recipes:tidy", kind: "recipe", title: "Tidy a folder", sub: "Recipe", appId: "dev.mini.recipes", ref: "tidy" },
    ]);
  });
  it("shape bots with their state, and mark the ones that cannot run now", () => {
    const hits = hitsFromBots(OUT["agent.bots.list.v1"], "roadmap", "dev.mini.agent");
    expect(hits.map((h) => h.ref)).toEqual(["b1", "b2"]);
    expect(hits[0]).toMatchObject({ kind: "bot", title: "Roadmap bot", sub: "researcher · auto" });
    expect(hits[0]).not.toHaveProperty("blocked");
    expect(hits[1]).toMatchObject({ sub: "pm · ask · Paused · 2 undelivered", blocked: true });
    expect(hitsFromBots({ bots: [{ id: "x", title: "Roadmap", enabled: false }] }, "roadmap", "a")[0]).toMatchObject({ sub: "Off", blocked: true });
    expect(hitsFromBots({ bots: [{ id: "x", title: "Roadmap", circuitState: "open" }] }, "roadmap", "a")[0]).toMatchObject({ sub: "Stopped after repeated failures", blocked: true });
  });
  it("carry what a bot's avatar is drawn from and the state it is in, and say its tagline", () => {
    const hits = hitsFromBots({ bots: [
      { id: "b1", title: "Roadmap bot", tagline: "Keeps the roadmap honest", role: "researcher", mode: "auto", look: { seed: "s1", hue: 210, glyph: "R", picture: true } },
      { id: "b2", title: "Roadmap old", role: "pm" },
      { id: "b3", title: "Roadmap off", enabled: false },
      { id: "b4", title: "Roadmap stuck", circuitState: "open", look: { seed: 7, hue: "red", glyph: 3 } },
      { id: "b5", title: "Quiet one", tagline: "Reads the roadmap aloud" },
    ] }, "roadmap", "a");
    expect(hits.map((h) => h.ref)).toEqual(["b1", "b2", "b3", "b4", "b5"]);
    expect(hits[0]).toMatchObject({ look: { seed: "s1", hue: 210, glyph: "R" }, state: "idle", sub: "Keeps the roadmap honest · auto" });
    // The list only says the bot has a picture; its bytes are asked for separately (`loadBotPictures`).
    expect(hits[0]?.look).toEqual({ seed: "s1", hue: 210, glyph: "R", picture: true });
    // An older Agent sends no look: the bot's id is the seed, as it is everywhere else.
    expect(hits[1]).toMatchObject({ look: { seed: "b2" }, state: "idle", sub: "pm" });
    expect(hits[2]?.state).toBe("paused");
    expect(hits[3]).toMatchObject({ look: { seed: "b4" }, state: "trouble" });
    expect(hits[3]?.look).toEqual({ seed: "b4" });
  });
});

describe("the pictures of bot hits", () => {
  const PNG = "data:image/png;base64,iVBORw0KGgo=";
  const hit = (ref: string, picture?: true): CrossHit => ({ id: `bot:a:${ref}`, kind: "bot", title: ref, sub: "Bot", appId: "a", ref, look: { seed: ref, ...(picture ? { picture } : {}) } });
  const actions = [act(BOT_PICTURE_ACTION, "a")];
  beforeEach(() => clearBotPictures());

  it("asks for a picture only of a bot that has one, with its id", async () => {
    const invoke = vi.fn(async (r: InvokeRequest) => ok({ picture: PNG, from: r.input }));
    await loadBotPictures([hit("b1", true), hit("b2")], actions, invoke);
    expect(invoke.mock.calls.map((c) => c[0])).toEqual([{ action: BOT_PICTURE_ACTION, input: { botId: "b1" } }]);
    expect(botPictures.value).toEqual({ b1: PNG });
  });
  it("asks again for nothing it has already read, however often the list is searched", async () => {
    const invoke = vi.fn(async (_r: InvokeRequest) => ok({ picture: PNG }));
    await loadBotPictures([hit("b1", true)], actions, invoke);
    await loadBotPictures([hit("b1", true), hit("b3", true)], actions, invoke);
    expect(invoke.mock.calls.map((c) => c[0].input)).toEqual([{ botId: "b1" }, { botId: "b3" }]);
  });
  it("leaves the generated face when the read fails or answers something that is not a picture", async () => {
    const answers: Record<string, () => Promise<InvokeResponse>> = {
      b1: async () => { throw new Error("down"); },
      b2: async () => ({ status: "error", error: { code: "x", message: "no" }, invocation: "i" }) as unknown as InvokeResponse,
      b3: async () => ok({ picture: "https://example.com/a.png" }),
      b4: async () => ok({ picture: PNG }),
    };
    const invoke = vi.fn(async (r: InvokeRequest) => (answers[(r.input as { botId: string }).botId] ?? (async () => ok({})))());
    await loadBotPictures(["b1", "b2", "b3", "b4"].map((r) => hit(r, true)), actions, invoke);
    expect(botPictures.value).toEqual({ b4: PNG });
  });
  it("asks nothing when the Agent offers no picture action, or only one that changes things", async () => {
    const invoke = vi.fn(async () => ok({ picture: PNG }));
    await loadBotPictures([hit("b1", true)], [], invoke);
    await loadBotPictures([hit("b1", true)], [act(BOT_PICTURE_ACTION, "a", "local")], invoke);
    expect(invoke).not.toHaveBeenCalled();
  });
  it("drops the picture of a bot whose look no longer says it has one", async () => {
    const invoke = vi.fn(async () => ok({ picture: PNG }));
    await loadBotPictures([hit("b1", true)], actions, invoke);
    await loadBotPictures([hit("b1")], actions, invoke);
    expect(botPictures.value).toEqual({});
  });
  it("does not make the caller wait on a slow picture to have the hits", () => {
    const invoke = vi.fn(() => new Promise<InvokeResponse>(() => {}));
    void loadBotPictures([hit("b1", true)], actions, invoke);
    expect(botPictures.value).toEqual({});
  });
});

describe("where a hit opens", () => {
  const hit = (kind: CrossHit["kind"], extra: Partial<CrossHit> = {}): CrossHit => ({ id: `${kind}:x`, kind, title: "x", appId: `dev.mini.${kind}`, ref: "id1", ...extra });
  it("opens each kind in its app with the params that app reads", () => {
    const none = () => false;
    expect(hitTarget(hit("note"), none)).toEqual({ appId: "dev.mini.note", params: { noteId: "id1" } });
    expect(hitTarget(hit("task"), none)).toEqual({ appId: "dev.mini.task", params: { task: "id1", taskId: "id1" } });
    expect(hitTarget(hit("recipe"), none)).toEqual({ appId: "dev.mini.recipe", params: { recipeId: "id1" } });
    expect(hitTarget(hit("bot"), none)).toEqual({ appId: "dev.mini.bot", params: { conversationId: "id1" } });
    expect(hitTarget(hit("chat"), none)).toEqual({ appId: "dev.mini.chat", params: { conversationId: "id1" } });
    // P8: a tab is brought to the front by id in its Browser view; an Editor file opens at the line it was left on.
    expect(hitTarget(hit("tab"), none)).toEqual({ appId: "dev.mini.tab", params: { tabId: "id1" } });
    expect(hitTarget(hit("recent", { ref: "src/a.ts", line: 3 }), none)).toEqual({ appId: "dev.mini.recent", params: { path: "src/a.ts", line: 3 } });
    expect(hitTarget(hit("bookmark"), none)).toBeNull();
  });
  it("opens a file in the Editor at its line, or in Files without the Editor", () => {
    const file = hit("file", { appId: "dev.mini.files", ref: "src/a.ts", line: 7 });
    expect(hitTarget(file, (id) => id === EDITOR_APP)).toEqual({ appId: EDITOR_APP, params: { path: "src/a.ts", line: 7 } });
    expect(hitTarget(file, () => false)).toEqual({ appId: "dev.mini.files", params: { path: "src/a.ts", line: 7 } });
    expect(hitTarget(hit("file", { ref: "b.md" }), () => true)).toEqual({ appId: EDITOR_APP, params: { path: "b.md" } });
  });
  it("triggers a bot in the shape the installed Agent declares", () => {
    expect(botTriggerInput(undefined, "b1")).toEqual({ botId: "b1", event: "palette.trigger", payload: {} });
    expect(botTriggerInput({ input: { properties: { botId: { type: "string" } } } } as never, "b1")).toEqual({ botId: "b1", event: "palette.trigger", payload: {} });
    expect(botTriggerInput({ input: { properties: { conversationId: { type: "string" }, kind: { type: "string" }, payload: { type: "string" } } } } as never, "b1")).toEqual({ conversationId: "b1", kind: "event", payload: "{}" });
    expect(botTriggerInput({ input: { properties: { conversationId: { type: "string" }, payload: { type: "object" } } } } as never, "b1")).toEqual({ conversationId: "b1", kind: "event", payload: {} });
  });
});

describe("crossSearch over every installed source", () => {
  it("calls each read-only action with its own input and merges the answers in order", async () => {
    const invoke = vi.fn(async (r: InvokeRequest) => ok(OUT[r.action]));
    const hits = await crossSearch("roadmap", ALL, invoke);
    expect(invoke).toHaveBeenCalledTimes(5);
    expect(invoke).toHaveBeenCalledWith({ action: "notes.search.v1", input: { query: "roadmap", limit: 8 } });
    expect(invoke).toHaveBeenCalledWith({ action: "files.search.v1", input: { query: "roadmap", path: "", maxDepth: 4, byteBudget: 500000 } });
    expect(invoke).toHaveBeenCalledWith({ action: "teamboard.tasks.list.v1", input: { query: "roadmap", limit: 8 } });
    expect(invoke).toHaveBeenCalledWith({ action: "recipes.list.v1", input: { q: "roadmap" } });
    expect(invoke).toHaveBeenCalledWith({ action: "agent.bots.list.v1", input: { q: "roadmap", limit: 8 } });
    expect(hits.map((h) => h.kind)).toEqual(["note", "note", "file", "file", "task", "task", "recipe", "bot", "bot"]);
  });
  it("asks Recipes to search when it can, in place of reading its whole list", async () => {
    const invoke = vi.fn(async (_r: InvokeRequest) => ok({ recipes: [{ id: "b", title: "Back up my notes to a folder", match: "all" }] }));
    const hits = await crossSearch("export notes", [act("recipes.list.v1", "dev.mini.recipes"), act("recipes.find.v1", "dev.mini.recipes")], invoke);
    expect(invoke.mock.calls.map(([r]) => r)).toEqual([{ action: "recipes.find.v1", input: { want: "export notes", limit: 5 } }]);
    expect(hits.map((h) => h.ref)).toEqual(["b"]);
  });
  it("never calls a search action that is not read-only", async () => {
    const invoke = vi.fn(async (r: InvokeRequest) => ok(OUT[r.action]));
    const hits = await crossSearch("roadmap", [act("notes.search.v1", "dev.mini.notes", "local"), act("agent.bots.list.v1", "dev.mini.agent", "external"), act("recipes.list.v1", "dev.mini.recipes")], invoke);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(hits.map((h) => h.kind)).toEqual(["recipe"]);
  });
  it("keeps what answered when one app fails or says no", async () => {
    const invoke = vi.fn(async (r: InvokeRequest): Promise<InvokeResponse> => {
      if (r.action === "files.search.v1") throw new Error("offline");
      if (r.action === "notes.search.v1") return { status: "denied", error: { code: "denied", message: "no" }, invocation: "i" } as unknown as InvokeResponse;
      return ok(OUT[r.action]);
    });
    const hits = await crossSearch("roadmap", ALL, invoke);
    expect([...new Set(hits.map((h) => h.kind))]).toEqual(["task", "recipe", "bot"]);
  });
  it("caps each kind at five rows", async () => {
    const invoke = vi.fn(async () => ok({ notes: Array.from({ length: 8 }, (_, i) => ({ id: `n${i}`, title: `Roadmap ${i}` })) }));
    expect(await crossSearch("roadmap", [act("notes.search.v1", "dev.mini.notes")], invoke)).toHaveLength(5);
  });
});

it("says a note's words on one line without the signs they are written with", () => {
  expect(unmarked("## What we need\n- [x] Venue\n- [ ] Flyers\n\nThe **total** is 4").replace(/\s+/g, " ")).toBe("What we need Venue Flyers The total is 4");
  expect(unmarked("Plan ## What we need - [x] Venue - [ ] Flyers")).toBe("Plan What we need Venue Flyers");
  expect(unmarked("London - Paris, 2 * 3 and # 4 > 1")).toBe("London - Paris, 2 * 3 and # 4 > 1");
});

it("lists a bot once, though the Agent's search of its chats finds its chat by the same name", async () => {
  const actions = [act("agent.bots.list.v1", "dev.mini.agent"), act("agent.conversations.search.v1", "dev.mini.agent")];
  const out: Record<string, unknown> = { "agent.bots.list.v1": { bots: [{ id: "b1", title: "Roadmap bot" }] }, "agent.conversations.search.v1": { conversations: [{ id: "b1", title: "Roadmap bot", bot: true }, { id: "c1", title: "Roadmap talk" }, { id: "b2", title: "Digest", bot: true, preview: "the roadmap bot said" }] } };
  const hits = await crossSearch("roadmap", actions, async (r) => ({ status: "ok", output: out[r.action], invocation: "i" }));
  expect(hits.map((h) => `${h.kind} ${h.ref}`)).toEqual(["chat c1", "chat b2", "bot b1"]);
});
