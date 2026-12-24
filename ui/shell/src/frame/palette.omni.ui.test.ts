// @vitest-environment happy-dom
// The palette's omni-search (notes, files, board tasks, recipes, bots), quick actions on the typed text, frecency,
// the deeper calculator rows and the layout-mode commands.
import { formatShortcut } from "@mini/kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, layout, paletteOpen } from "../state/store";
import { layoutMode } from "../state/layoutModeModel";
import { usageInfo } from "../state/usage";
import { Palette } from "./Palette";
import { must } from "../testSupport";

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
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return {
    ...m,
    api: {
      ...m.api,
      actions: async () => ACTIONS,
      coreSettings: async () => ({}),
      saveCoreSettings: async () => ({}),
      invoke: (r: { action: string; input?: unknown }) => invoke(r),
      usage: async () => usage,
      usageRecord: async () => ({ recorded: true }),
      iconUrl: () => "",
    },
  };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

const app = (id: string, name: string, category = "productivity") => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const INSTALLED = [app("dev.mini.browser", "Browser", "browser"), app("dev.mini.notes", "Notes"), app("dev.mini.files", "Files"), app("dev.mini.editor", "Editor", "developer"), app("dev.mini.teamboard", "Teamboard"), app("dev.mini.recipes", "Recipes"), app("dev.mini.agent", "Agent", "agent")];

let root: HTMLElement;
const field = () => root.querySelector<HTMLInputElement>('[role="combobox"]')!;
const options = () => [...root.querySelectorAll<HTMLElement>('[role="option"]')];
const option = (text: string) => options().find((o) => o.textContent?.includes(text))!;
const groups = () => [...root.querySelectorAll<HTMLElement>('[role="group"]')].map((g) => g.getAttribute("aria-label"));
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
async function type(text: string) {
  const el = field();
  el.value = text;
  await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
}
const key = (k: string) => act(() => { field().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const hover = (el: HTMLElement) => act(() => { el.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
const opened = (appId: string) => layout.value.items.find((i) => i.appId === appId);
async function open(query?: string) {
  act(() => render(h(Palette, {}), root));
  await flush();
  if (query !== undefined) { await type(query); await flush(240); }
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = INSTALLED; layout.value = { mode: 1, items: [] }; layoutMode.value = "shell";
  usage = { enabled: true, proactive: true, windowDays: 30, apps: [] }; usageInfo.value = null;
  pictureAnswer = async () => ({ picture: PNG });
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; apps.value = []; layout.value = { mode: 1, items: [] }; layoutMode.value = "shell"; usageInfo.value = null; vi.unstubAllGlobals(); vi.clearAllMocks(); });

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
    act(() => render(null, root));
    apps.value = INSTALLED.filter((a) => (a as { id: string }).id !== "dev.mini.editor"); layout.value = { mode: 1, items: [] };
    await open("roadmap");
    act(() => option("roadmap.md").click());
    expect(opened("dev.mini.files")?.params).toEqual({ path: "docs/roadmap.md", line: 12 });
  });

  it("opens a task on the board and a recipe in Recipes", async () => {
    await open("roadmap");
    act(() => option("Write the roadmap").click());
    expect(opened("dev.mini.teamboard")?.params).toEqual({ task: "T-1", taskId: "T-1" });
    act(() => render(null, root));
    await open("roadmap");
    act(() => option("Roadmap digest").click());
    expect(opened("dev.mini.recipes")?.params).toEqual({ recipeId: "r1" });
  });

  it("runs a recipe only from its button", async () => {
    await open("roadmap");
    hover(option("Roadmap digest"));
    const run = [...root.querySelectorAll<HTMLButtonElement>(".pal-detail button")].find((b) => b.textContent?.includes("Run recipe"))!;
    await act(async () => { run.click(); });
    expect(invoke).toHaveBeenCalledWith({ action: "recipes.run.v1", input: { id: "r1" } });
  });

  it("opens a recipe that has a part for the agent instead of running it: the run would stop where the agent takes over", async () => {
    await open("roadmap");
    await hover(option("Roadmap review"));
    const detail = () => must(root.querySelector(".pal-detail"));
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
    const run = [...root.querySelectorAll<HTMLButtonElement>(".pal-detail button")].find((b) => b.textContent?.includes("Run now"))!;
    await act(async () => { run.click(); });
    expect(invoke).toHaveBeenCalledWith({ action: "agent.bot.trigger.v1", input: { conversationId: "b1", kind: "event", payload: "{}" } });
    act(() => render(null, root));
    await open("roadmap");
    act(() => option("Roadmap bot").click());
    expect(opened("dev.mini.agent")?.params).toEqual({ conversationId: "b1" });
  });

  it("does not offer to run a paused bot", async () => {
    await open("roadmap");
    hover(option("Roadmap nagger"));
    expect([...root.querySelectorAll(".pal-detail button")].some((b) => b.textContent?.includes("Run now"))).toBe(false);
    expect(root.querySelector(".pal-detail")!.textContent).toContain("cannot run now");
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
    expect(root.querySelector(".pal-detail .mini-bot .mini-bot-glyph")?.textContent).toBe("R");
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
    expect(root.querySelector(".pal-detail .mini-bot img.mini-bot-pic")?.getAttribute("src")).toBe(PNG);
  });
  it("keeps the generated face when the picture cannot be read or is not a picture", async () => {
    pictureAnswer = async () => { throw new Error("down"); };
    await open("roadmap");
    expect(option("Roadmap bot").querySelector("img.mini-bot-pic")).toBeNull();
    expect(option("Roadmap bot").querySelector(".mini-bot-glyph")?.textContent).toBe("R");
    act(() => render(null, root));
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
    expect(root.querySelector("#pal-hints .pal-foot-main")!.textContent).toBe(`Open ${formatShortcut("Enter")}`);
  });
});

describe("quick actions on the typed text", () => {
  it("saves the text as a note or adds a board task", async () => {
    await open("buy milk");
    expect(groups()).toContain("Quick actions");
    await act(async () => { option("Save as a note").click(); });
    expect(invoke).toHaveBeenCalledWith({ action: "notes.create.v1", input: { text: "buy milk" } });
    act(() => render(null, root));
    await open("buy milk");
    await act(async () => { option("Add a board task").click(); });
    // The board's action sends data out (SRC-06): the verb asks once first, naming it, and only that press runs it.
    expect(invoke).not.toHaveBeenCalledWith({ action: "teamboard.task.create.v1", input: { title: "buy milk" } });
    const step = must(root.querySelector<HTMLElement>(".pal-confirm"), "the confirm step");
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
    act(() => render(null, root));
    usage = { enabled: true, proactive: true, windowDays: 30, apps: [{ app: "dev.mini.terminal", opens: 0, actions: [{ action: "terminal.panes.v2", count: 7 }] }] };
    await open("terminal");
    expect(options()[0]!.textContent).toContain("List terminal panes");
  });
  it("puts the most opened app first before anything is typed", async () => {
    usage = { enabled: true, proactive: true, windowDays: 30, apps: [{ app: "dev.mini.recipes", opens: 9, actions: [] }] };
    await open();
    const appsGroup = [...root.querySelectorAll<HTMLElement>('[role="group"]')].find((g) => g.getAttribute("aria-label") === "Apps")!;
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
    act(() => render(null, root));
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
