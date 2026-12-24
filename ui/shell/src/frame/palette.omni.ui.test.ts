// @vitest-environment happy-dom
// Consolidated Palette UI suite (omni, named, peek, send to, slips, typed place, workspace) using paletteRecallHarness.
import { labReel } from "../state/labs";
import { layoutMode } from "../state/layoutModeModel";
import { protection } from "../state/lock";
import { apps, contexts, layout, openWorkspaceSearch, paletteOpen, paletteScoped, toasts } from "../state/store";
import { usageInfo } from "../state/usage";
import { IntentChooser, intentAsk } from "./IntentChooser";
import { Palette } from "./Palette";
import { formatShortcut } from "@mini/kit";
import type { InvokeRequest } from "@mini/types";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePaletteRecallEnv, mockApp as app, must, flush } from "./paletteRecall.fixture";

const mockApi = vi.hoisted(() => ({
  actions: async () => [] as unknown[],
  coreSettings: async () => ({}) as Record<string, unknown>,
  saveCoreSettings: async () => ({}) as unknown,
  iconUrl: () => "",
  invoke: async (..._args: unknown[]): Promise<unknown> => ({ status: "ok", invocation: "i", output: {} }),
  usage: async (): Promise<unknown> => ({ enabled: false, proactive: false, apps: [], recent: [] }),
  usageRecord: async (): Promise<unknown> => ({ recorded: true }),
}));

function resetMockApi() {
  mockApi.actions = async () => [];
  mockApi.coreSettings = async () => ({});
  mockApi.saveCoreSettings = async () => ({});
  mockApi.iconUrl = () => "";
  mockApi.invoke = async () => ({ status: "ok", invocation: "i", output: {} });
  mockApi.usage = async () => ({ enabled: false, proactive: false, apps: [], recent: [] });
  mockApi.usageRecord = async () => ({ recorded: true });
}

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return {
    ...m,
    api: {
      ...m.api,
      actions: (...a: unknown[]) => (mockApi.actions as (...x: unknown[]) => unknown)(...a),
      coreSettings: (...a: unknown[]) => (mockApi.coreSettings as (...x: unknown[]) => unknown)(...a),
      saveCoreSettings: (...a: unknown[]) => (mockApi.saveCoreSettings as (...x: unknown[]) => unknown)(...a),
      iconUrl: (...a: unknown[]) => (mockApi.iconUrl as (...x: unknown[]) => unknown)(...a),
      invoke: (...a: unknown[]) => (mockApi.invoke as (...x: unknown[]) => unknown)(...a),
      usage: (...a: unknown[]) => (mockApi.usage as (...x: unknown[]) => unknown)(...a),
      usageRecord: (...a: unknown[]) => (mockApi.usageRecord as (...x: unknown[]) => unknown)(...a),
    },
  };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

const env = usePaletteRecallEnv();
const { field, options, option } = env;
beforeEach(() => { resetMockApi(); });
describe("Palette · omni", () => {
  const A = (id: string, appId: string, sideEffect = "none", title = id, properties: Record<string, unknown> = {}) => ({ id, appId, appName: appId, title, sideEffect, input: { type: "object", properties } });
  const ACTIONS = [
    A("notes.search.v1", "dev.mini.notes"), A("files.search.v1", "dev.mini.files"), A("teamboard.tasks.list.v1", "dev.mini.teamboard"), A("recipes.list.v1", "dev.mini.recipes"), A("agent.bots.list.v1", "dev.mini.agent"), A("agent.bot.picture.v1", "dev.mini.agent"),
    A("notes.create.v1", "dev.mini.notes", "local", "Create a note", { text: { type: "string" } }),
    A("teamboard.task.create.v1", "dev.mini.teamboard", "external", "Create a task", { title: { type: "string" } }),
    A("recipes.run.v1", "dev.mini.recipes", "local", "Run a recipe", { id: { type: "string" } }),
    A("agent.bot.trigger.v1", "dev.mini.agent", "local", "Trigger a bot", { conversationId: { type: "string" }, kind: { type: "string" }, payload: { type: "string" } }),
    A("terminal.start.v2", "dev.mini.terminal", "none", "Start a terminal session"),
    A("terminal.panes.v2", "dev.mini.terminal", "none", "List terminal panes"),
  ];
  const OUT: Record<string, unknown> = {
    "notes.search.v1": { notes: [{ id: "n1", title: "Launch thoughts", text: "the roadmap is long", snippet: "the roadmap is long" }] },
    "files.search.v1": { results: [{ path: "docs/roadmap.md", kind: "file", match: "text", line: 12 }] },
    "teamboard.tasks.list.v1": { tasks: [{ id: "T-1", title: "Write the roadmap", column: "Doing" }] },
    "recipes.list.v1": { recipes: [{ id: "r1", title: "Roadmap digest", description: "Weekly", category: "productivity", steps: [{ action: "notes.search.v1" }] }, { id: "r3", title: "Roadmap review", description: "Asks the agent", category: "productivity", steps: [{ action: "notes.search.v1" }], prompt: "Sum up {{steps.0.output}}" }, { id: "r2", title: "Backup", description: "Copy", category: "ops" }] },
    "agent.bots.list.v1": { bots: [{ id: "b1", title: "Roadmap bot", role: "researcher", mode: "auto", enabled: true, look: { seed: "b1", glyph: "R", picture: true } }, { id: "b2", title: "Roadmap nagger", role: "pm", mode: "ask", enabled: true, paused: true }] },
  };
  const PNG = "data:image/png;base64,iVBORw0KGgo=";
  // What the Agent answers when asked for a bot's picture; a test swaps it to make the read slow, fail or answer wrongly.
  let pictureAnswer: (r: { input?: unknown }) => Promise<unknown> = async () => ({ picture: PNG });
  const invoke = vi.fn(async (r: { action: string; input?: unknown }) => ({ status: "ok", invocation: "i", output: r.action === "agent.bot.picture.v1" ? await pictureAnswer(r) : OUT[r.action] ?? {} }));
  let usage: unknown = { enabled: true, proactive: true, windowDays: 30, apps: [] };

  const app = (id: string, name: string, category = "productivity") => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
  const INSTALLED = [app("dev.mini.browser", "Browser", "browser"), app("dev.mini.notes", "Notes"), app("dev.mini.files", "Files"), app("dev.mini.editor", "Editor", "developer"), app("dev.mini.teamboard", "Teamboard"), app("dev.mini.recipes", "Recipes"), app("dev.mini.agent", "Agent", "agent")];

  const option = (text: string) => options().find((o) => o.textContent?.includes(text))!;
  const groups = () => [...env.root.querySelectorAll<HTMLElement>('[role="group"]')].map((g) => g.getAttribute("aria-label"));
  async function type(text: string) {
    const el = field();
    el.value = text;
    await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
  }
  const key = (k: string) => act(() => { field().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
  const hover = (el: HTMLElement) => act(() => { el.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
  const opened = (appId: string) => layout.value.items.find((i) => i.appId === appId);
  async function open(query?: string) {
    act(() => render(h(Palette, {}), env.root));
    await flush();
    if (query !== undefined) { await type(query); await flush(240); }
  }

  beforeEach(() => {
    Object.assign(mockApi, {
      actions: async () => ACTIONS,
        coreSettings: async () => ({}),
        saveCoreSettings: async () => ({}),
        invoke: (r: { action: string; input?: unknown }) => invoke(r),
        usage: async () => usage,
        usageRecord: async () => ({ recorded: true }),
        iconUrl: () => "",
    });
  });

  beforeEach(() => {
    apps.value = INSTALLED; layout.value = { mode: 1, items: [] }; layoutMode.value = "shell";
    usage = { enabled: true, proactive: true, windowDays: 30, apps: [] }; usageInfo.value = null;
    pictureAnswer = async () => ({ picture: PNG });
  });

  describe("omni-search in the palette", () => {
    it("lists notes, files, board tasks, recipes and bots under their own headings", async () => {
      await open("roadmap");
      expect(groups()).toEqual(expect.arrayContaining(["Notes", "Files", "Board tasks", "Recipes", "Bots"]));
      // The note matched in its body, not its title: the app's answer is trusted.
      expect(option("Launch thoughts")).toBeDefined();
      expect(option("roadmap.md")).toBeDefined();
      expect(option("Write the roadmap")).toBeDefined();
      expect(option("Roadmap digest")).toBeDefined();
      expect(option("Backup")).toBeUndefined();
      expect(option("Roadmap bot")).toBeDefined();
      expect(invoke).toHaveBeenCalledWith({ action: "notes.search.v1", input: { query: "roadmap", limit: 8 } });
      expect(invoke).toHaveBeenCalledWith({ action: "files.search.v1", input: { query: "roadmap", path: "", maxDepth: 4, byteBudget: 500000 } });
      // Typing alone never runs anything that changes things.
      expect(invoke.mock.calls.map((c) => c[0].action).filter((a) => /create|run|trigger/.test(a))).toEqual([]);
    });

    it("opens a note in Notes with its id", async () => {
      await open("roadmap");
      act(() => option("Launch thoughts").click());
      expect(opened("dev.mini.notes")?.params).toEqual({ noteId: "n1" });
    });

    it("opens a file in the Editor at its line, and in Files without the Editor", async () => {
      await open("roadmap");
      act(() => option("roadmap.md").click());
      expect(opened("dev.mini.editor")?.params).toEqual({ path: "docs/roadmap.md", line: 12 });
      act(() => render(null, env.root));
      apps.value = INSTALLED.filter((a) => (a as { id: string }).id !== "dev.mini.editor"); layout.value = { mode: 1, items: [] };
      await open("roadmap");
      act(() => option("roadmap.md").click());
      expect(opened("dev.mini.files")?.params).toEqual({ path: "docs/roadmap.md", line: 12 });
    });

    it("opens a task on the board and a recipe in Recipes", async () => {
      await open("roadmap");
      act(() => option("Write the roadmap").click());
      expect(opened("dev.mini.teamboard")?.params).toEqual({ task: "T-1", taskId: "T-1" });
      act(() => render(null, env.root));
      await open("roadmap");
      act(() => option("Roadmap digest").click());
      expect(opened("dev.mini.recipes")?.params).toEqual({ recipeId: "r1" });
    });

    it("runs a recipe only from its button", async () => {
      await open("roadmap");
      hover(option("Roadmap digest"));
      const run = [...env.root.querySelectorAll<HTMLButtonElement>(".pal-detail button")].find((b) => b.textContent?.includes("Run recipe"))!;
      await act(async () => { run.click(); });
      expect(invoke).toHaveBeenCalledWith({ action: "recipes.run.v1", input: { id: "r1" } });
    });

    it("opens a recipe that has a part for the agent instead of running it: the run would stop where the agent takes over", async () => {
      await open("roadmap");
      await hover(option("Roadmap review"));
      const detail = () => must(env.root.querySelector(".pal-detail"));
      expect(detail().textContent).toContain("Opens this recipe.");
      expect([...detail().querySelectorAll("button")].map((b) => b.textContent)).not.toContain("Run recipe");
      await act(async () => { option("Roadmap review").click(); });
      await vi.waitFor(() => expect(opened("dev.mini.recipes")?.params).toEqual({ recipeId: "r3" }));
      expect(invoke.mock.calls.map((c) => c[0].action)).not.toContain("recipes.run.v1");
    });

    it("opens a bot in the agent, and triggers it from 'Run now' in the shape the Agent declares", async () => {
      await open("roadmap");
      hover(option("Roadmap bot"));
      expect(option("Roadmap bot").getAttribute("aria-selected")).toBe("true");
      const run = [...env.root.querySelectorAll<HTMLButtonElement>(".pal-detail button")].find((b) => b.textContent?.includes("Run now"))!;
      await act(async () => { run.click(); });
      expect(invoke).toHaveBeenCalledWith({ action: "agent.bot.trigger.v1", input: { conversationId: "b1", kind: "event", payload: "{}" } });
      act(() => render(null, env.root));
      await open("roadmap");
      act(() => option("Roadmap bot").click());
      expect(opened("dev.mini.agent")?.params).toEqual({ conversationId: "b1" });
    });

    it("does not offer to run a paused bot", async () => {
      await open("roadmap");
      hover(option("Roadmap nagger"));
      expect([...env.root.querySelectorAll(".pal-detail button")].some((b) => b.textContent?.includes("Run now"))).toBe(false);
      expect(env.root.querySelector(".pal-detail")!.textContent).toContain("cannot run now");
    });

    it("draws a bot's own avatar beside it, in the list and in its detail, and keeps the tile for everything else", async () => {
      await open("roadmap");
      const mark = option("Roadmap bot").querySelector<HTMLElement>(".mini-bot");
      if (!mark) throw new Error("No avatar beside the bot's result");
      // The name is beside it, so the avatar says nothing of its own.
      expect(mark.getAttribute("aria-hidden")).toBe("true");
      expect(mark.querySelector(".mini-bot-glyph")?.textContent).toBe("R");
      expect(mark.getAttribute("data-state")).toBe("idle");
      expect(option("Roadmap nagger").querySelector(".mini-bot")?.getAttribute("data-state")).toBe("paused");
      expect(option("Roadmap digest").querySelector(".mini-bot")).toBeNull();
      hover(option("Roadmap bot"));
      expect(env.root.querySelector(".pal-detail .mini-bot .mini-bot-glyph")?.textContent).toBe("R");
    });

    it("draws a bot's own picture where it has one, after the list is already up", async () => {
      let release: (v: unknown) => void = () => {};
      pictureAnswer = () => new Promise((r) => { release = r; });
      await open("roadmap");
      // The row is there at once, drawn from its look; the picture has not come yet.
      expect(option("Roadmap bot").querySelector(".mini-bot-glyph")?.textContent).toBe("R");
      expect(option("Roadmap bot").querySelector("img.mini-bot-pic")).toBeNull();
      release({ picture: PNG });
      await flush();
      expect(option("Roadmap bot").querySelector("img.mini-bot-pic")?.getAttribute("src")).toBe(PNG);
      expect(option("Roadmap bot").querySelector(".mini-bot-glyph")).toBeNull();
      // A bot that says it has no picture is not asked and keeps its face.
      expect(option("Roadmap nagger").querySelector("img.mini-bot-pic")).toBeNull();
      expect(invoke.mock.calls.filter((c) => c[0].action === "agent.bot.picture.v1").map((c) => c[0].input)).toEqual([{ botId: "b1" }]);
      hover(option("Roadmap bot"));
      expect(env.root.querySelector(".pal-detail .mini-bot img.mini-bot-pic")?.getAttribute("src")).toBe(PNG);
    });
    it("keeps the generated face when the picture cannot be read or is not a picture", async () => {
      pictureAnswer = async () => { throw new Error("down"); };
      await open("roadmap");
      expect(option("Roadmap bot").querySelector("img.mini-bot-pic")).toBeNull();
      expect(option("Roadmap bot").querySelector(".mini-bot-glyph")?.textContent).toBe("R");
      act(() => render(null, env.root));
      pictureAnswer = async () => ({ picture: "https://example.com/a.png" });
      await open("roadmap");
      expect(option("Roadmap bot").querySelector("img.mini-bot-pic")).toBeNull();
      expect(option("Roadmap bot").querySelector(".mini-bot-glyph")?.textContent).toBe("R");
    });
    it("asks for a picture once while the palette stays open, however much is typed", async () => {
      await open("roadmap");
      await type("roadmap b");
      await flush(240);
      await type("roadmap");
      await flush(240);
      expect(invoke.mock.calls.filter((c) => c[0].action === "agent.bot.picture.v1")).toHaveLength(1);
      expect(option("Roadmap bot").querySelector("img.mini-bot-pic")).not.toBeNull();
    });
    it("says Return opens these rows", async () => {
      await open("roadmap");
      hover(option("Launch thoughts"));
      expect(env.root.querySelector("#pal-hints .pal-foot-main")!.textContent).toBe(`Open ${formatShortcut("Enter")}`);
    });
  });

  describe("quick actions on the typed text", () => {
    it("saves the text as a note or adds a board task", async () => {
      await open("buy milk");
      expect(groups()).toContain("Quick actions");
      await act(async () => { option("Save as a note").click(); });
      expect(invoke).toHaveBeenCalledWith({ action: "notes.create.v1", input: { text: "buy milk" } });
      act(() => render(null, env.root));
      await open("buy milk");
      await act(async () => { option("Add a board task").click(); });
      // The board's action sends data out (SRC-06): the verb asks once first, naming it, and only that press runs it.
      expect(invoke).not.toHaveBeenCalledWith({ action: "teamboard.task.create.v1", input: { title: "buy milk" } });
      const step = must(env.root.querySelector<HTMLElement>(".pal-confirm"), "the confirm step");
      expect(step.textContent).toContain("Create a task sends data out of Mini");
      const run = must([...step.querySelectorAll("button")].find((b) => b.textContent === "Run Create a task"), "its Run button");
      expect(document.activeElement).toBe(run);
      await act(async () => { run.click(); });
      expect(invoke).toHaveBeenCalledWith({ action: "teamboard.task.create.v1", input: { title: "buy milk" } });
    });
    it("are not shown before anything is typed", async () => {
      await open();
      expect(groups()).not.toContain("Quick actions");
    });
  });

  describe("frecency in the palette", () => {
    it("lifts the action a person uses often among equal matches", async () => {
      await open("terminal");
      expect(options()[0]!.textContent).toContain("Start a terminal session");
      act(() => render(null, env.root));
      usage = { enabled: true, proactive: true, windowDays: 30, apps: [{ app: "dev.mini.terminal", opens: 0, actions: [{ action: "terminal.panes.v2", count: 7 }] }] };
      await open("terminal");
      expect(options()[0]!.textContent).toContain("List terminal panes");
    });
    it("puts the most opened app first before anything is typed", async () => {
      usage = { enabled: true, proactive: true, windowDays: 30, apps: [{ app: "dev.mini.recipes", opens: 9, actions: [] }] };
      await open();
      const appsGroup = [...env.root.querySelectorAll<HTMLElement>('[role="group"]')].find((g) => g.getAttribute("aria-label") === "Apps")!;
      expect(appsGroup.querySelector('[role="option"]')!.textContent).toContain("Recipes");
    });
  });

  describe("calculator depth in the palette", () => {
    it("leads with base conversions and date sums", async () => {
      await open("255 to hex");
      expect(options()[0]!.textContent).toContain("0xFF");
      expect(groups()[0]).toBe("Calculator");
      await type("days until 2999-01-01");
      expect(options()[0]!.textContent).toMatch(/\d days/);
    });
    it("converts a time between zones", async () => {
      await open("15:00 UTC to JST");
      expect(options()[0]!.textContent).toContain("12:00 AM JST, next day");
    });
  });

  describe("layout modes from the palette", () => {
    it("switches to a single-surface mode and back", async () => {
      await open("browser mode");
      await act(async () => { option("Switch to Browser mode").click(); });
      expect(layoutMode.value).toBe("browser");
      act(() => render(null, env.root));
      await open("workspace");
      await act(async () => { option("Show the full workspace").click(); });
      expect(layoutMode.value).toBe("shell");
    });
    it("offers only the modes whose app is installed", async () => {
      await open("mode");
      expect(option("Switch to Agent mode")).toBeDefined();
      expect(option("Switch to Editor mode")).toBeDefined();
      expect(option("Switch to Terminal mode")).toBeUndefined();
    });
  });
});

describe("Palette · named", () => {
  const A = (id: string, appId: string, appName: string, title = id, description = "") => ({ id, appId, appName, title, description, sideEffect: "none", input: { type: "object", properties: {} } });
  // A big catalog whose names all hold what is typed, inside another word. (It used to be in their descriptions, where a word inside another no longer matches.)
  const MANY = Array.from({ length: 150 }, (_, i) => A(`tools.job${i}.v1`, "dev.mini.tools", "Tools", `Prelunchtime job ${i}`, "Look up one entry, count what changed and hand it over to the next step"));
  let extra: ReturnType<typeof A>[] = [];
  let tabs: { id: string; title: string; url: string }[] = [];
  let found: Record<string, unknown> = {};
  let late: Promise<void> | null = null;
  const invoke = async (r: InvokeRequest) => {
    if (r.action === "browser.tabs.list.v1") return { status: "ok", invocation: "i", output: { tabs } };
    if (late) await late;
    return { status: "ok", invocation: "i", output: found[r.action] ?? {} };
  };
  const SOURCES = [["notes.search.v1", "notes", "Notes"], ["files.search.v1", "files", "Files"], ["agent.conversations.list.v1", "agent", "Agent"]] as const;
  const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "browser", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;

  const titles = () => options().map((o) => o.querySelector(".a")!.textContent);
  const place = (title: string) => titles().indexOf(title) + 1;
  async function search(text: string) {
    act(() => render(h(Palette, {}), env.root)); await flush();
    const el = env.root.querySelector<HTMLInputElement>('[role="combobox"]')!; el.value = text;
    await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); await flush(240);
  }
  const tab = (id: string, title: string, url = `https://${id}.test/`) => ({ id, title, url });

  beforeEach(() => {
    Object.assign(mockApi, {
      actions: async () => [A("browser.tabs.list.v1", "dev.mini.browser", "Browser", "List tabs"), ...SOURCES.map(([id, a, n]) => A(id, `dev.mini.${a}`, n)), ...extra, ...MANY], coreSettings: async () => ({}), invoke: (r: InvokeRequest) => invoke(r), usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "",
    });
  });

  beforeEach(() => {
    extra = []; tabs = []; found = {}; late = null;
    apps.value = [app("dev.mini.browser", "Browser"), app("dev.mini.tools", "Tools")];
    contexts.value = { local: [{ id: "ws-a", name: "A" }], accounts: [], active: { workspace: "ws-a" } } as never;
    layout.value = { mode: 1, items: [] }; layoutMode.value = "shell"; usageInfo.value = null; toasts.value = [];
  });

  describe("an open tab, among many commands", () => {
    it("whose title starts with what was typed comes first when nothing else is named by it", async () => {
      tabs = [tab("t1", "Lunch menu")];
      await search("lunch");
      expect(options().length).toBeGreaterThan(40);
      expect(place("Lunch menu")).toBe(1);
    });

    it("with exactly the title typed comes first, before one that only starts with it", async () => {
      tabs = [tab("t1", "Lunch menu for next week"), tab("t2", "Lunch menu")];
      await search("lunch menu");
      expect(titles().slice(0, 2)).toEqual(["Lunch menu", "Lunch menu for next week"]);
    });

    it("comes right after a command that is named as well, and Return still runs the command", async () => {
      extra = [A("tools.lunch.v1", "dev.mini.tools", "Tools", "Lunch order"), A("tools.lunch2.v1", "dev.mini.tools", "Tools", "Lunch bill")];
      tabs = [tab("t1", "Lunch menu")];
      await search("lunch");
      expect(titles()[0]).toMatch(/^Lunch (order|bill)$/);
      expect(place("Lunch menu")).toBe(2);
      expect(options()[0]!.getAttribute("aria-selected")).toBe("true");
    });

    it("with exactly the title typed beats a command that only starts with it", async () => {
      extra = [A("tools.lunch.v1", "dev.mini.tools", "Tools", "Lunch order")];
      tabs = [tab("t1", "Lunch")];
      await search("lunch");
      expect(place("Lunch")).toBe(1);
    });

    it("is found by the words of its title in any order", async () => {
      tabs = [tab("t1", "The lunch menu - Cafe")];
      await search("menu lunch");
      expect(place("The lunch menu - Cafe")).toBe(1);
    });

    it("leaves a page named in full first: Settings opens Settings", async () => {
      tabs = [tab("t1", "Settings")];
      await search("settings");
      expect(options()[0]!.id).toContain("page");
      expect(titles().slice(0, 3).filter((t) => t === "Settings").length).toBeGreaterThanOrEqual(2);
    });

    it("matched only by its address stays below, and every row is listed once", async () => {
      tabs = [tab("t1", "Cafe", "https://lunch.test/")];
      await search("lunch");
      expect(place("Cafe")).toBeGreaterThan(40);
      const ids = options().map((o) => o.id);
      expect(new Set(ids).size).toBe(ids.length);
    });

    it("is not lost behind five tabs that only have the word in their address", async () => {
      tabs = [...Array.from({ length: 6 }, (_, i) => tab(`u${i}`, `Page ${i}`, `https://x.test/lunch/${i}`)), tab("t1", "Lunch")];
      await search("lunch");
      expect(place("Lunch")).toBe(1);
    });
  });

  describe("a note, file or chat, among many commands", () => {
    const note = (title: string) => ({ "notes.search.v1": { notes: [{ id: "n1", title, text: "Soup" }] } });
    const file = (path: string) => ({ "files.search.v1": { results: [{ path, kind: "file" }] } });
    const chat = (title: string) => ({ "agent.conversations.list.v1": { conversations: [{ id: "c1", title }] } });

    it.each([
      ["note", note("Lunch"), "Lunch"], ["note", note("Lunch ideas"), "Lunch ideas"],
      ["file", file("docs/lunch.md"), "lunch.md"], ["file", file("docs/lunch-ideas.md"), "lunch-ideas.md"],
      ["chat", chat("Lunch"), "Lunch"], ["chat", chat("Lunch ideas"), "Lunch ideas"],
    ])("a %s named by what was typed comes first", async (_, out, title) => {
      found = out;
      await search("lunch");
      expect(options().length).toBeGreaterThan(40);
      expect(place(title)).toBe(1);
    });

    it("each stand under their own heading after a command that is named as well", async () => {
      extra = [A("tools.lunch.v1", "dev.mini.tools", "Tools", "Lunch order")];
      tabs = [tab("t1", "Lunch menu")];
      found = { ...note("Lunch ideas"), ...file("docs/lunch-list.md"), ...chat("Lunch plans") };
      await search("lunch");
      expect(titles().slice(0, 5)).toEqual(["Lunch order", "Lunch menu", "Lunch ideas", "lunch-list.md", "Lunch plans"]);
      expect([...env.root.querySelectorAll('[role="group"]')].slice(0, 5).map((g) => g.getAttribute("aria-label"))).toEqual(["Actions", "Open tabs", "Notes", "Files", "Agent chats"]);
    });

    it("found only by its words inside stays below", async () => {
      found = { "notes.search.v1": { notes: [{ id: "n1", title: "Shopping", text: "for lunch" }] } };
      await search("lunch");
      expect(place("Shopping")).toBeGreaterThan(40);
    });
  });

  describe("a row that is found late", () => {
    let come = () => {};
    const selected = () => env.root.querySelector('[role="option"][aria-selected="true"] .a')?.textContent;
    beforeEach(() => { late = new Promise((r) => { come = r; }); });

    it("is listed first, and Return still opens the row that was there", async () => {
      tabs = [tab("t1", "Lunch menu")];
      found = { "notes.search.v1": { notes: [{ id: "n1", title: "Lunch" }] } };
      await search("lunch");
      expect(selected()).toBe("Lunch menu");
      await flush(600); await act(async () => { come(); }); await flush(20);
      expect(titles().slice(0, 2)).toEqual(["Lunch", "Lunch menu"]);
      expect(selected()).toBe("Lunch menu");
    });

    it("is selected when it comes right after the typing", async () => {
      tabs = [tab("t1", "Lunch menu")];
      found = { "notes.search.v1": { notes: [{ id: "n1", title: "Lunch" }] } };
      await search("lunch"); await act(async () => { come(); }); await flush(20);
      expect(selected()).toBe("Lunch");
    });
  });
});

describe("Palette · peek", () => {
  const A = (id: string, appId: string, sideEffect = "none") => ({ id, appId, appName: appId, title: id, sideEffect, input: { type: "object", properties: {} } });
  let ACTIONS = [A("notes.search.v1", "dev.mini.notes"), A("notes.get.v1", "dev.mini.notes"), A("files.search.v1", "dev.mini.files"), A("files.read.v1", "dev.mini.files")];
  const ALL = ACTIONS;
  const NOTE = "# Launch thoughts\n\n## Next\n\n- [ ] draw the **roadmap**\n- [x] <img src=x onerror=alert(1)>\n\n![cat](https://x.test/cat.png)";
  const OUT: Record<string, unknown> = {
    "notes.search.v1": { notes: [{ id: "n1", title: "Launch thoughts", snippet: "the roadmap is long" }, { id: "n2", title: "Second roadmap", snippet: "x" }] },
    "files.search.v1": { results: [{ path: "docs/roadmap.md", kind: "file", match: "text", line: 2 }] },
    "files.read.v1": { size: 30, preview: { kind: "markdown", content: "intro\nthe roadmap\nend" } },
  };
  let noteAnswer: (id: string) => Promise<unknown>;
  const invoke = vi.fn(async (r: { action: string; input?: unknown }) => ({ status: "ok", invocation: "i", output: r.action === "notes.get.v1" ? await noteAnswer((r.input as { id: string }).id) : OUT[r.action] ?? {} }));

  let style: HTMLStyleElement;
  const option = (text: string) => must([...env.root.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.includes(text)), text);
  const peek = () => env.root.querySelector<HTMLElement>(".pal-peek");
  const reads = (id = "notes.get.v1") => invoke.mock.calls.filter((c) => c[0].action === id).map((c) => c[0].input);
  const hover = (text: string) => act(() => { option(text).dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
  async function open(query = "roadmap") {
    act(() => render(h(Palette, {}), env.root));
    await flush();
    const el = field();
    el.value = query;
    await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush(240);
  }

  beforeEach(() => {
    Object.assign(mockApi, {
      actions: async () => ACTIONS, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), invoke: (r: { action: string; input?: unknown }) => invoke(r), usage: async () => ({ enabled: true, proactive: true, windowDays: 30, apps: [] }), usageRecord: async () => ({ recorded: true }), iconUrl: () => "",
    });
  });

  beforeEach(() => {
    ACTIONS = ALL;
    noteAnswer = async (id) => ({ note: { id, text: id === "n1" ? NOTE : "# Second roadmap\nother words" } });
    apps.value = [app("dev.mini.notes", "Notes"), app("dev.mini.files", "Files")]; layout.value = { mode: 1, items: [] }; usageInfo.value = null; protection.value = null;
    style = document.createElement("style"); document.head.appendChild(style);
  });
  afterEach(() => { style.remove(); paletteOpen.value = false; apps.value = []; usageInfo.value = null; protection.value = null; vi.unstubAllGlobals(); vi.clearAllMocks(); });

  describe("a found thing beside the list", () => {
    it("shows a note as a person reads it, with the typed words marked and nothing that can act", async () => {
      await open();
      hover("Launch thoughts");
      await flush(180);
      const p = must(peek(), "preview");
      expect(p.getAttribute("aria-label")).toBe("Preview of Launch thoughts");
      expect(p.closest("[aria-live], [role='status']")).toBeNull();
      expect(p.querySelector("h4")?.textContent).toBe("Next");
      expect([...p.querySelectorAll("li")].map((l) => l.textContent)).toEqual(["To do: draw the roadmap", "Done: <img src=x onerror=alert(1)>"]);
      expect(p.querySelector("mark")?.textContent).toBe("roadmap");
      expect(p.textContent).toContain("Picture: cat");
      expect(p.querySelector("img, a, button, input, script")).toBeNull();
      // The row's own sentence stays with it.
      expect(env.root.querySelector(".pal-detail")?.textContent).toContain("Opens this note in Notes.");
    });

    it("numbers a file's lines and marks the matched one", async () => {
      await open();
      hover("roadmap.md");
      await flush(180);
      expect(reads("files.read.v1")).toEqual([{ path: "docs/roadmap.md", maxBytes: 256_000, trackRecent: false }]);
      expect(peek()?.querySelector("[data-hit]")?.textContent).toBe("Found on line 2the roadmap");
    });

    it("reads only where the selection rests, once, and ignores an answer for a row that was left", async () => {
      let first: (v: unknown) => void = () => {};
      noteAnswer = (id) => (id === "n1" ? new Promise((r) => { first = r; }) : Promise.resolve({ note: { id, text: "# Second roadmap\nother words" } }));
      await open();
      hover("Launch thoughts");
      hover("roadmap.md");
      await flush(180);
      expect(reads().filter((r) => (r as { id: string }).id === "n1")).toEqual([]);
      hover("Launch thoughts");
      await flush(180);
      hover("Second roadmap");
      await flush(180);
      await act(async () => { first({ note: { id: "n1", text: "late words" } }); });
      await flush();
      expect(peek()?.textContent).toBe("other words");
      // Back on a row that has answered: at once, and not asked again.
      hover("Launch thoughts");
      await flush();
      expect(peek()?.textContent).toBe("late words");
      expect(reads().filter((r) => (r as { id: string }).id === "n1")).toHaveLength(1);
    });

    it("asks nothing while the side is not on screen", async () => {
      style.textContent = ".pal-detail { display: none; }";
      await open();
      hover("Launch thoughts");
      await flush(180);
      expect(reads()).toEqual([]);
      expect(reads("files.read.v1")).toEqual([]);
    });

    it("leaves the row's sentence when the app fails, and never calls an action that changes something", async () => {
      noteAnswer = async () => { throw new Error("gone"); };
      await open();
      hover("Launch thoughts");
      await flush(180);
      expect(peek()).toBeNull();
      expect(env.root.querySelector(".pal-detail")?.textContent).toContain("Opens this note in Notes.");
      invoke.mockClear();
      ACTIONS = ALL.map((a) => (a.id === "notes.get.v1" ? { ...a, sideEffect: "local" } : a));
      await open();
      hover("Launch thoughts");
      await flush(180);
      expect(reads()).toEqual([]);
    });

    it("forgets what it read when Mini locks and when the launcher closes", async () => {
      await open();
      hover("Launch thoughts");
      await flush(180);
      expect(peek()).not.toBeNull();
      await act(async () => { protection.value = { state: "locked" } as never; });
      expect(peek()).toBeNull();
      await act(async () => { protection.value = null; });
      invoke.mockClear();
      await open();
      hover("Launch thoughts");
      await flush(180);
      expect(reads()).toEqual([{ id: "n1" }]);
    });

    it("scrolls from the field with Alt+Page Down and Alt+Page Up, and a new row starts at its top", async () => {
      await open();
      hover("Launch thoughts");
      await flush(180);
      const side = must(env.root.querySelector<HTMLElement>(".pal-detail"), "side");
      Object.defineProperty(side, "clientHeight", { value: 300, configurable: true });
      const press = (key: string) => { const e = new KeyboardEvent("keydown", { key, altKey: true, bubbles: true, cancelable: true }); act(() => { field().dispatchEvent(e); }); return e; };
      const picked = field().getAttribute("aria-activedescendant");
      expect(press("PageDown").defaultPrevented).toBe(true);
      expect(side.scrollTop).toBe(252);
      press("PageDown"); press("PageUp");
      expect(side.scrollTop).toBe(252);
      expect(field().getAttribute("aria-activedescendant")).toBe(picked);
      // Once what is shown is longer than the side, the key is named.
      Object.defineProperty(side, "scrollHeight", { value: 900, configurable: true });
      hover("Second roadmap");
      expect(side.scrollTop).toBe(0);
      await flush(180);
      expect(peek()?.querySelector(".pal-peek-keys")?.textContent).toMatch(/Page Down to read on$/);
    });
  });
});

describe("Palette · send to", () => {
  const A = (id: string, appId: string, sideEffect = "none") => ({ id, appId, appName: appId, title: id, sideEffect, input: { type: "object", properties: {} } });
  const ACTIONS = [A("notes.search.v1", "dev.mini.notes"), A("notes.get.v1", "dev.mini.notes"), A("notes.create.v1", "dev.mini.notes", "local")];
  const invoke = vi.fn(async (r: { action: string; input?: unknown }) => ({ status: "ok", invocation: "i", output: r.action === "notes.search.v1" ? { notes: [{ id: "n1", title: "Roadmap", text: "short", snippet: "short" }] } : { note: { id: "n1", title: "Roadmap", text: "The whole note" } } }));

  const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
  const handler = { id: "dev.mini.editor/view:main", appId: "dev.mini.editor", appName: "Editor", title: "Edit as a draft", intent: "share.text", kind: "view", view: "main", icon: "/e.svg" };
  const delivered: unknown[] = [];
  const asked: string[] = [];
  let root: HTMLElement, chooser: HTMLElement, opener: HTMLButtonElement;
  const option = (text: string) => must([...root.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.includes(text)));
  const press = (key: string, opts: KeyboardEventInit = {}) => act(async () => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...opts })); });
  /** The launcher as the shell mounts it: there while it is open. */
  const Shell = ({ floating }: { floating?: boolean }) => (paletteOpen.value ? h(Palette, { standalone: floating }) : null);
  async function open(query: string, floating = false) {
    opener.focus();
    paletteOpen.value = true;
    act(() => render(h(Shell, { floating }), root));
    await flush();
    const el = must(root.querySelector<HTMLInputElement>('[role="combobox"]'));
    el.value = query;
    await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush(240);
    el.focus();
  }
  const select = (text: string) => act(() => { option(text).dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
  const menu = () => [...root.querySelectorAll<HTMLElement>(".lp-act .t")].map((e) => e.textContent);
  /** The chooser is up and has the keyboard. */
  const chooserUp = async () => { await vi.waitFor(() => { expect(intentAsk.value).not.toBeNull(); expect(document.activeElement?.getAttribute("aria-label")).toBe("Find an app"); }); await flush(); };

  beforeEach(() => {
    Object.assign(mockApi, {
      actions: async () => ACTIONS, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), invoke: (r: { action: string; input?: unknown }) => invoke(r), usage: async () => ({ enabled: true, proactive: true, windowDays: 30, apps: [] }), usageRecord: async () => ({ recorded: true }), iconUrl: () => "",
    });
  });

  beforeEach(() => {
    delivered.length = 0; asked.length = 0; localStorage.clear();
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("/api/v1/intents?")) { asked.push(url); return { ok: true, json: async () => ({ handlers: [handler] }) }; }
      if (url.endsWith("/api/v1/intents/deliver")) { delivered.push(JSON.parse(String(init?.body))); return { ok: true, json: async () => ({ ok: true, status: "opened" }) }; }
      return new Promise(() => {});
    }));
    apps.value = [app("dev.mini.notes", "Notes"), app("dev.mini.editor", "Editor")]; layout.value = { mode: 1, items: [] }; usageInfo.value = null;
    root = document.createElement("div"); chooser = document.createElement("div"); opener = document.createElement("button");
    document.body.append(opener, root, chooser);
    act(() => render(h(IntentChooser, {}), chooser));
  });
  afterEach(() => { act(() => { render(null, root); render(null, chooser); }); chooser.remove(); opener.remove(); paletteOpen.value = false; intentAsk.value = null; apps.value = []; layout.value = { mode: 1, items: [] }; vi.unstubAllGlobals(); vi.clearAllMocks(); });

  describe("Send to… in the launcher", () => {
    it("sends a found note as Notes, with its whole text, once an app is picked", async () => {
      await open("roadmap"); await select("Roadmap");
      await press("k", { ctrlKey: true });
      expect(menu()).toContain("Send to…");
      await act(async () => { must([...root.querySelectorAll<HTMLElement>(".lp-act")].find((b) => b.textContent?.includes("Send to…"))).click(); });
      await chooserUp();
      expect(root.querySelector(".palette")).toBeNull();
      expect(chooser.textContent).toContain("From Notes");
      expect(chooser.textContent).toContain("The whole note");
      expect(delivered).toEqual([]);
      await press("Enter");
      await vi.waitFor(() => expect(delivered).toEqual([{ from: "dev.mini.notes", intent: "share.text", data: { title: "Roadmap", text: "The whole note", back: { view: "main", params: { noteId: "n1" } } }, handler: handler.id }]));
      expect(layout.value.items).toEqual([]);
    });

    it("runs on its key, and Escape in the chooser puts the keyboard back where the person was", async () => {
      await open("roadmap"); await select("Roadmap");
      await press("S", { ctrlKey: true, shiftKey: true });
      await chooserUp();
      await press("Escape");
      await vi.waitFor(() => { expect(intentAsk.value).toBeNull(); expect(document.activeElement).toBe(opener); });
      expect(delivered).toEqual([]);
    });

    it("sends what was typed without naming an app that did not send it", async () => {
      await open("buy oat milk"); await select("Save as a note");
      await press("S", { ctrlKey: true, shiftKey: true });
      await chooserUp();
      expect(asked.at(-1)).not.toContain("from=");
      expect(chooser.textContent).toContain("From the command bar");
      await press("Enter");
      await vi.waitFor(() => expect(layout.value.items.find((i) => i.appId === "dev.mini.editor")?.params).toEqual({ intent: "share.text", data: { text: "buy oat milk" } }));
      expect(delivered).toEqual([]);
    });

    it("offers nothing on a row with nothing to send, and its key does nothing there", async () => {
      await open("Editor"); await select("Editor");
      await press("S", { ctrlKey: true, shiftKey: true });
      await flush();
      expect(intentAsk.value).toBeNull();
      expect(paletteOpen.value).toBe(true);
      await press("k", { ctrlKey: true });
      expect(menu().filter((t) => t?.startsWith("Send"))).toEqual([]);
    });

    it("is left out while Mini is locked", async () => {
      const { sendToAction } = await import("./palette/sendTo");
      const it = { id: "clip:1", kind: "clipboard" as const, title: "x", data: { text: "x" } };
      const s = { typed: "", selection: null, actions: [], close: () => {} };
      expect(sendToAction(it, { ...s, off: false })).toMatchObject({ id: "send", title: "Send to…", key: "Mod+Shift+S" });
      expect(sendToAction(it, { ...s, off: true })).toBeNull();
    });

    describe("in the floating launcher", () => {
      const posted: { type: string; payload?: Record<string, unknown> }[] = [];
      const sent = () => posted.filter((m) => m.type === "palette.dispatch").map((m) => m.payload);
      beforeEach(() => { posted.length = 0; vi.stubGlobal("__MINI__", { desktop: true }); vi.stubGlobal("ipc", { postMessage: (m: string) => posted.push(JSON.parse(m)) }); });

      it("asks the main window, naming the thing and nothing that is in it; the chooser there sends it", async () => {
        await open("roadmap", true); await select("Roadmap");
        await press("S", { ctrlKey: true, shiftKey: true });
        expect(sent()).toEqual([{ kind: "send", hit: { id: expect.any(String), kind: "note", title: "Roadmap", appId: "dev.mini.notes", ref: "n1" } }]);
        expect(intentAsk.value).toBeNull();
        expect(invoke.mock.calls.map((c) => c[0].action)).not.toContain("notes.get.v1");
        const { handlePaletteDispatch } = await import("./commands");
        paletteOpen.value = false; // It is open in its own window, not in this one.
        handlePaletteDispatch(must(sent()[0]));
        await chooserUp();
        expect(chooser.textContent).toContain("The whole note");
        expect(delivered).toEqual([]);
        await press("Enter");
        await vi.waitFor(() => expect(delivered).toMatchObject([{ from: "dev.mini.notes", data: { text: "The whole note" } }]));
      });

      it("sends typed words the same way, and says so when they are too long for its message", async () => {
        await open("buy oat milk", true); await select("Save as a note");
        await press("S", { ctrlKey: true, shiftKey: true });
        expect(sent()).toEqual([{ kind: "send", words: { text: "buy oat milk", from: "the command bar" } }]);
        const { sendToAction } = await import("./palette/sendTo");
        const close = vi.fn(), row = sendToAction({ id: "clip:1", kind: "clipboard", title: "x", data: { text: "x" } }, { off: false, typed: "", selection: null, actions: [], close, post: () => false });
        row?.run();
        expect(close).not.toHaveBeenCalled();
      });

      it("sends nothing for a message that does not name a thing the launcher can send", async () => {
        const { runSendPayload } = await import("./palette/sendTo");
        for (const p of [{}, { hit: { id: "x" } }, { hit: { id: "recipe:1", kind: "recipe", title: "R", appId: "dev.mini.notes" } }, { words: { text: "  " } }]) await runSendPayload({ kind: "send", ...p });
        expect(intentAsk.value).toBeNull();
        expect(delivered).toEqual([]);
      });
    });

    it("reads nothing before it is asked to: moving onto the row and opening the menu do not fetch the note", async () => {
      await open("roadmap"); await select("Roadmap"); await press("k", { ctrlKey: true });
      expect(invoke.mock.calls.map((c) => c[0].action)).not.toContain("notes.get.v1");
    });
  });
});

describe("Palette · slips", () => {
  const A = (id: string, appId: string, title: string, description = "") => ({ id, appId, appName: appId, title, description, sideEffect: "none", input: { type: "object", properties: {} } });
  const ACTIONS = [
    A("browser.tabs.list.v1", "dev.mini.browser", "List tabs"), A("notes.search.v1", "dev.mini.notes", "Search notes"),
    A("platform.day.plan.v1", "dev.mini.platform", "Plan an hour", "Puts an hour on the day, with a budget for each part of it."),
  ];
  let notes: unknown[] = [];
  const OUT: Record<string, () => unknown> = {
    "browser.tabs.list.v1": () => ({ tabs: [{ id: "t1", title: "Kitchen budget", url: "https://sheets.test/1" }, { id: "t2", title: "Kitchen secret", url: "https://secret.test", private: true }] }),
    "notes.search.v1": () => ({ notes }),
  };

  const options = () => [...env.root.querySelectorAll<HTMLElement>('[role="option"]')].map((o) => o.querySelector(".a")?.textContent ?? "");
  const line = () => env.root.querySelector(".pal-instead")?.textContent ?? null;
  async function search(text: string) {
    const el = must(env.root.querySelector<HTMLInputElement>('[role="combobox"]'));
    el.value = text;
    await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush(240);
  }

  beforeEach(() => {
    Object.assign(mockApi, {
      actions: async () => ACTIONS, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), invoke: async (r: { action: string }) => ({ status: "ok", invocation: "i", output: OUT[r.action]?.() ?? {} }), usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "",
    });
  });

  beforeEach(async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    notes = [];
    apps.value = [app("dev.mini.browser", "Browser"), app("dev.mini.notes", "Notes"), app("dev.mini.schedule", "Schedule")];
    layout.value = { mode: 1, items: [] }; usageInfo.value = null; paletteOpen.value = true;
    act(() => render(h(Palette, {}), env.root));
    await flush();
  });

  describe("a slip in the launcher", () => {
    it("lists what was meant, on top, and says so once", async () => {
      await search("setings");
      expect(line()).toBe("Showing results for settings");
      expect(options()[0]).toBe("Settings");
      await search("broswer");
      expect(line()).toBe("Showing results for browser");
      expect(options()[0]).toBe("Browser");
    });
    it("says nothing when the word is right, or stands for a thing by another name", async () => {
      await search("settings");
      expect(line()).toBeNull();
      await search("calendar");
      expect(line()).toBeNull();
      expect(options()[0]).toBe("Schedule");
    });
    it("finds an open tab by a slip, and never a private one", async () => {
      await search("kitchn budgte");
      expect(options()).toContain("Kitchen budget");
      expect(line()).toBe("Showing results for kitchen budget");
      await search("kitchen secrte");
      expect(options()).not.toContain("Kitchen secret");
      expect(line()).toBeNull();
    });
    it("gives way to a thing that has the words as typed", async () => {
      notes = [{ id: "n1", title: "Setings of the old lamp", text: "" }];
      await search("setings");
      expect(options()).toContain("Setings of the old lamp");
      expect(options()).not.toContain("Settings");
      expect(line()).toBeNull();
    });
    it("drops an action that only mentions the word once something is called that", async () => {
      await search("budget");
      expect(options()).toContain("Kitchen budget");
      expect(options()).not.toContain("Plan an hour");
    });
  });
});

describe("Palette · typed place", () => {
  const A = (id: string, appId: string, appName: string) => ({ id, appId, appName, title: id, sideEffect: "none", input: { type: "object", properties: {} } });
  const ACTIONS = [
    A("notes.search.v1", "dev.mini.notes", "Notes"), A("notes.list.v1", "dev.mini.notes", "Notes"), A("files.search.v1", "dev.mini.files", "Files"),
    A("browser.tabs.list.v1", "dev.mini.browser", "Browser"), A("browser.history.search.v1", "dev.mini.browser", "Browser"), A("agent.conversations.search.v1", "dev.mini.agent", "Agent"), A("agent.conversations.list.v1", "dev.mini.agent", "Agent"),
  ];
  let out: Record<string, unknown> = {};
  const invoke = vi.fn(async (r: InvokeRequest) => {
    const o = out[r.action];
    if (o instanceof Error) throw o;
    return { status: "ok", invocation: "i", output: o ?? {} };
  });

  const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: id.endsWith("agent") ? "agent" : "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
  const INSTALLED = [app("dev.mini.notes", "Notes"), app("dev.mini.files", "Files"), app("dev.mini.browser", "Browser"), app("dev.mini.agent", "Agent")];
  const tree = (ws: string) => ({ local: [{ id: "ws-a", name: "A" }, { id: "ws-b", name: "B" }], accounts: [], active: { workspace: ws } }) as never;

  const options = () => [...env.root.querySelectorAll<HTMLElement>('[id="pal-list"] [role="option"]')];
  const group = (name: string) => [...env.root.querySelectorAll<HTMLElement>('#pal-list [role="group"]')].find((g) => g.getAttribute("aria-label") === name);
  async function type(text: string) { const el = field(); el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); }
  const key = async (k: string, more: KeyboardEventInit = {}) => { await act(async () => { (document.activeElement ?? field()).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await flush(); };
  async function open(query?: string, standalone = false) {
    act(() => render(h(Palette, { standalone }), env.root));
    await flush();
    if (query !== undefined) { await type(query); await flush(240); }
  }
  const shut = () => act(() => render(null, env.root));

  beforeEach(() => {
    Object.assign(mockApi, {
      actions: async () => ACTIONS, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), invoke: (r: InvokeRequest) => invoke(r), usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "",
    });
  });

  beforeEach(() => {
    out = {
      "notes.search.v1": { notes: Array.from({ length: 12 }, (_, i) => ({ id: `n${i}`, title: `Budget ${i}`, text: "private words" })) },
      "files.search.v1": { results: [{ path: "docs/budget.md", kind: "file" }] },
      "browser.tabs.list.v1": { tabs: [{ id: "t1", title: "Budget site", url: "https://money.test/budget" }] },
      "browser.history.search.v1": { entries: [{ title: "Budget news", url: "https://news.test/budget" }] },
    };
    apps.value = INSTALLED; contexts.value = tree("ws-a");
    layout.value = { mode: 1, items: [] }; layoutMode.value = "shell"; usageInfo.value = null; toasts.value = [];
  });

  const chip = () => env.root.querySelector<HTMLElement>("#pal-place");
  const asked = () => [...new Set(invoke.mock.calls.map(([r]) => r.action))];
  const said = () => env.root.querySelector(".pal-empty")?.textContent ?? "";

  describe("one place, typed", () => {
    it("asks only that place's app, lists more of it than usual, and says so beside the field", async () => {
      await open("in notes budget");
      expect(field().value).toBe("budget");
      expect(chip()?.textContent).toBe("Only in Notes");
      expect(field().getAttribute("aria-describedby")).toContain("pal-place");
      expect(asked()).toEqual(["notes.search.v1"]);
      expect(options()).toHaveLength(12);
      expect(options().every((o) => /^Budget \d+/.test(o.querySelector(".a")?.textContent ?? ""))).toBe(true);
    });
    it("comes on as the word is finished, and goes on Backspace before the first letter", async () => {
      await open("notes: ");
      expect(chip()?.textContent).toBe("Only in Notes");
      expect(field().value).toBe("");
      expect(said()).toContain("Only in Notes. Type what to look for.");
      await type("budget"); await flush(240);
      field().setSelectionRange(0, 0);
      await key("Backspace"); await flush(240);
      expect(chip()).toBeNull();
      expect(field().value).toBe("budget");
      expect(asked()).toContain("files.search.v1");
      expect(option("budget.md")).toBeDefined();
    });
    it("leaves Backspace after a letter to the field", async () => {
      await open("in notes budget");
      field().setSelectionRange(6, 6);
      await key("Backspace");
      expect(chip()).not.toBeNull();
    });
    it("goes on the first Escape and on its button, and Mini stays open with the words", async () => {
      paletteOpen.value = true;
      await open("in notes budget");
      expect(env.root.querySelector(".pal-tip-esc")?.textContent).toContain("search everywhere");
      await key("Escape");
      expect(chip()).toBeNull();
      expect(field().value).toBe("budget");
      expect(paletteOpen.value).toBe(true);
      await type(""); await type("in notes budget");
      await act(async () => { must(chip()?.querySelector("button"), "its button").click(); });
      expect(chip()).toBeNull();
      expect(document.activeElement).toBe(field());
    });
    it("says a place has nothing, and Return then looks everywhere", async () => {
      await open("in chats budget");
      expect(said()).toBe('Nothing in Chats matches “budget”.');
      expect(options().map((o) => o.querySelector(".a")?.textContent)).toEqual(["Search everywhere for “budget”"]);
      await key("Enter"); await flush(240);
      expect(chip()).toBeNull();
      expect(option("budget.md")).toBeDefined();
    });
    it("does not call a place empty when its app did not answer", async () => {
      out["notes.search.v1"] = new Error("down");
      await open("in notes budget");
      expect(said()).toBe("");
      expect(env.root.querySelector(".pal-notice")?.textContent).toContain("Couldn't search Notes");
    });
    it("says nothing is missing while the words are still being looked for everywhere again", async () => {
      await open("in chats budget");
      await key("Escape");
      expect(env.root.querySelector(".pal-nomatch")?.textContent ?? "").not.toContain("Nothing");
    });
    it("turns to the tab Mini has for Settings and Apps, and back", async () => {
      await open("in settings theme");
      const tab = () => env.root.querySelector('.scopes [aria-selected="true"]')?.textContent;
      expect(tab()).toBe("Settings");
      expect(chip()?.textContent).toBe("Only in Settings");
      expect(options().length).toBeGreaterThan(0);
      await key("Escape");
      expect(tab()).toBe("All");
      expect(field().value).toBe("theme");
    });
    it("ends when another tab is picked, and does not come back with the first", async () => {
      await open("in notes budget");
      const tabs = () => [...env.root.querySelectorAll<HTMLElement>('.scopes [role="tab"]')];
      await act(async () => { must(tabs()[2], "a tab").click(); }); await flush();
      expect(chip()).toBeNull();
      await act(async () => { must(tabs()[0], "All").click(); }); await flush();
      expect(chip()).toBeNull();
    });
    it("leaves ordinary searches alone", async () => {
      for (const q of ["in progress", "notes", "files changed", "in notes"]) {
        await open(q);
        expect(chip(), q).toBeNull();
        expect(field().value).toBe(q);
        shut();
      }
    });
    it("offers the places while one is typed, and Return takes the first", async () => {
      await open("in ");
      expect(group("Look in one place")?.querySelectorAll('[role="option"]').length).toBe(6);
      await type("in no");
      expect(options()[0]?.textContent).toContain("Search only in Notes");
      await key("Enter");
      expect(chip()?.textContent).toBe("Only in Notes");
      expect(field().value).toBe("");
      expect(document.activeElement).toBe(field());
    });
    it("is off while the Reel or the search of one workspace says where to look", async () => {
      labReel.value = true;
      await open("in notes budget");
      expect(chip()).toBeNull();
      expect(field().value).toBe("in notes budget");
      shut();
      labReel.value = false; paletteScoped.value = true;
      await open("in notes budget");
      expect(chip()).toBeNull();
    });
    it("is mentioned in the foot until it has been used once", async () => {
      await open();
      expect(env.root.querySelector(".pal-foot")?.textContent).toContain("Type “in notes” to look only there");
      await type("in notes ");
      await key("Escape");
      expect(env.root.querySelector(".pal-foot")?.textContent).not.toContain("to look only there");
    });
    it("works in the floating launcher, and starts without a place there each time", async () => {
      await open("in notes budget", true);
      expect(chip()?.textContent).toBe("Only in Notes");
      await key("Escape"); await key("Escape");
      await flush();
      expect(chip()).toBeNull();
      expect(field().value).toBe("");
    });
  });
});

describe("Palette · workspace", () => {
  const A = (id: string, appId: string, appName: string) => ({ id, appId, appName, title: id, sideEffect: "none", input: { type: "object", properties: {} } });
  const ACTIONS = [A("browser.tabs.list.v1", "dev.mini.browser", "Browser"), A("editor.files.recent.v1", "dev.mini.editor", "Editor"), A("agent.conversations.search.v1", "dev.mini.agent", "Agent"), A("agent.conversations.list.v1", "dev.mini.agent", "Agent")];
  type Out = Record<string, Record<string, unknown>>;
  let data: Out = {};
  let hold: Promise<void> | null = null;
  const invoke = vi.fn(async (r: InvokeRequest) => {
    if (hold) await hold;
    const out = data[r.context?.workspace ?? ""]?.[r.action];
    if (out instanceof Error) throw out;
    return { status: "ok", invocation: "i", output: out ?? {} };
  });

  const app = (id: string, name: string, category = "productivity") => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
  const tree = (ws: string) => ({ local: [{ id: "ws-a", name: "A" }, { id: "ws-b", name: "B" }], accounts: [], active: { workspace: ws } }) as never;
  const SAME_NAMES = (ws: string) => ({
    "browser.tabs.list.v1": { tabs: [{ id: `tab-${ws}`, title: "Release notes", url: `https://${ws}.test/release` }, { id: `priv-${ws}`, title: "Release private", url: "https://p.test", private: true }] },
    "editor.files.recent.v1": { files: [{ path: "docs/release.md", active: true }] },
    "agent.conversations.search.v1": { conversations: [{ id: `chat-${ws}`, title: "Release plan" }] },
    "agent.conversations.list.v1": { conversations: [{ id: `chat-${ws}`, title: "Release plan" }] },
  });

  const groups = () => [...env.root.querySelectorAll<HTMLElement>('[role="group"]')].map((g) => g.getAttribute("aria-label"));
  const notice = () => env.root.querySelector(".pal-notice")?.textContent ?? null;
  async function type(text: string) { const el = field(); el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); }
  const opened = (appId: string) => layout.value.items.find((i) => i.appId === appId);
  async function open(query?: string) {
    act(() => render(h(Palette, {}), env.root));
    await flush();
    if (query !== undefined) { await type(query); await flush(240); }
  }
  const lastToast = () => toasts.value.at(-1)?.text;

  beforeEach(() => {
    Object.assign(mockApi, {
      actions: async () => ACTIONS, coreSettings: async () => ({}), invoke: (r: InvokeRequest) => invoke(r), usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "",
    });
  });

  beforeEach(() => {
    data = { "ws-a": SAME_NAMES("ws-a"), "ws-b": SAME_NAMES("ws-b") };
    hold = null;
    apps.value = [app("dev.mini.browser", "Browser", "browser"), app("dev.mini.editor", "Editor", "developer"), app("dev.mini.agent", "Agent", "agent")];
    contexts.value = tree("ws-a");
    layout.value = { mode: 1, items: [] }; layoutMode.value = "shell"; usageInfo.value = null; toasts.value = [];
  });

  describe("workspace search in the palette", () => {
    it("shows the tab, Editor file and chat of the workspace in front, each under its type, never private tabs", async () => {
      await open("release");
      expect(groups()).toEqual(expect.arrayContaining(["Open tabs", "Open in the Editor", "Agent chats"]));
      expect(option("Release notes")?.textContent).toContain("ws-a.test");
      expect(option("release.md")?.textContent).toContain("docs · In front in the Editor");
      expect(option("Release private")).toBeUndefined();
      expect(invoke.mock.calls.every(([r]) => r.context?.workspace === "ws-a")).toBe(true);
    });

    it("drops an answer that lands after a workspace switch", async () => {
      let release!: () => void;
      hold = new Promise((r) => { release = r; });
      await open("release");
      act(() => { contexts.value = tree("ws-b"); }); // switched while ws-a's answer was on its way
      release(); hold = null;
      await flush(240);
      // Only ws-b's own answer (searched again after the switch) is shown.
      expect(option("Release notes")?.textContent).toContain("ws-b.test");
      expect(options().some((o) => o.textContent?.includes("ws-a.test"))).toBe(false);
    });

    it("shows a small notice naming a source that failed, and keeps the others", async () => {
      data["ws-a"]!["browser.tabs.list.v1"] = new Error("offline") as never;
      await open("release");
      expect(notice()).toBe("Couldn't search Browser just now, so its results are missing.");
      expect(option("release.md")).toBeDefined();
    });

    it("brings a live tab to the front, and opens the Editor file and chat in their apps", async () => {
      data["ws-a"]!["editor.files.recent.v1"] = { files: [{ path: "docs/release.md", active: true, exists: true }] };
      await open("release");
      await act(async () => { option("Release notes")!.click(); });
      await flush();
      expect(opened("dev.mini.browser")?.params).toEqual({ tabId: "tab-ws-a" });
      await act(async () => { option("release.md")!.click(); });
      await flush();
      expect(opened("dev.mini.editor")?.params).toEqual({ path: "docs/release.md" });
      await act(async () => { option("Release plan")!.click(); });
      await flush();
      expect(opened("dev.mini.agent")?.params).toEqual({ conversationId: "chat-ws-a" });
      expect(toasts.value).toEqual([]);
    });

    it("says a closed tab is no longer available instead of opening a new one", async () => {
      await open("release");
      data["ws-a"]!["browser.tabs.list.v1"] = { tabs: [] }; // closed after the search
      await act(async () => { option("Release notes")!.click(); });
      await flush();
      expect(lastToast()).toBe('"Release notes" is no longer available. The tab was closed.');
      expect(opened("dev.mini.browser")).toBeUndefined();
    });

    it("says a moved Editor file is no longer available", async () => {
      await open("release");
      data["ws-a"]!["editor.files.recent.v1"] = { files: [{ path: "docs/release.md", exists: false }] };
      await act(async () => { option("release.md")!.click(); });
      await flush();
      expect(lastToast()).toBe("docs/release.md is no longer available. It was moved or deleted.");
      expect(opened("dev.mini.editor")).toBeUndefined();
    });

    it("says a deleted chat is no longer available", async () => {
      await open("release");
      data["ws-a"]!["agent.conversations.list.v1"] = { conversations: [] };
      data["ws-a"]!["agent.conversations.search.v1"] = { conversations: [] };
      await act(async () => { option("Release plan")!.click(); });
      await flush();
      expect(lastToast()).toBe('The conversation "Release plan" is no longer available.');
      expect(opened("dev.mini.agent")).toBeUndefined();
    });

    it("refuses a result once the person has switched workspace", async () => {
      await open("release");
      const row = option("Release plan")!;
      contexts.value = tree("ws-b"); // the row is still on screen for a moment
      await act(async () => { row.click(); });
      await flush();
      expect(opened("dev.mini.agent")).toBeUndefined();
    });

    it("openWorkspaceSearch opens the palette with the query, and fills an open palette", async () => {
      act(() => { openWorkspaceSearch("release"); });
      expect(paletteOpen.value).toBe(true);
      await open();
      expect(field().value).toBe("release");
      act(() => { openWorkspaceSearch("plan"); });
      await flush();
      expect(field().value).toBe("plan");
    });
  });
});
