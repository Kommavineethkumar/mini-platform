// @vitest-environment happy-dom
// The Agent with the keyboard alone: a control that goes away hands focus on instead of dropping it, long lists are one Tab
// stop with arrow keys, and what opens over the chat takes the keyboard, closes on Escape and gives it back.
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MemoryItem } from "../src/core/memory";
import type { Step, TodoItem } from "../src/core/types";
import { AskCard, RequestCard } from "../src/ui/AskCard";
import { RecoveryBanner } from "../src/ui/BotStudio";
import { ChangesPane } from "../src/ui/ChangesPane";
import { Chat } from "../src/ui/Chat";
import { Queue } from "../src/ui/Composer";
import { TodoList } from "../src/ui/common";
import { Controller, type UiState } from "../src/ui/controller";
import { FilesTree } from "../src/ui/FilesTree";
import { FindInChat } from "../src/ui/FindInChat";
import { JumpToLatest } from "../src/ui/JumpToLatest";
import { Markdown } from "../src/ui/markdown";
import { MemorySheet } from "../src/ui/MemorySheet";
import { PanelSwitcher } from "../src/ui/Panel";
import { Composer } from "../src/ui/parts";

vi.mock("../src/ui/askBridge", async (orig) => ({ ...(await orig<typeof import("../src/ui/askBridge")>()), inShell: () => true, answerQuestion: vi.fn(async () => ({ ok: true })) }));

let root: HTMLElement;
const controllers: Controller[] = [];
const wasWidth = window.innerWidth;
const wasMedia = window.matchMedia;
const setWidth = (w: number) => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: w });
  Object.defineProperty(window, "matchMedia", { configurable: true, value: undefined });
};
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
  Object.defineProperty(window, "innerWidth", { configurable: true, value: wasWidth });
  Object.defineProperty(window, "matchMedia", { configurable: true, value: wasMedia });
});

const settle = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const must = <T,>(v: T | null | undefined, what = "element"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const byLabel = (label: string) => must(document.querySelector<HTMLElement>(`[aria-label="${label}"]`), label);
const button = (text: string) => must([...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim().startsWith(text)), text);
/** Enter or Space on a button: it has the focus, then it is pressed. */
const press = async (el: HTMLElement) => { await act(async () => { el.focus(); el.click(); }); await settle(); };
const key = async (k: string, o: KeyboardEventInit = {}) => {
  await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });
  await settle();
};
const at = () => document.activeElement as HTMLElement;
const box = () => must(document.querySelector<HTMLTextAreaElement>("#ag-input"), "message box");

// ---------------------------------------------------------------- composer

const fake = (o: object = {}) => ({
  followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [{ kind: "page", label: "This page", icon: "doc", action: "browser.read.v1", hint: "What the page says" }], contextMeter: () => null,
  loadSkills: async () => {}, draftOf: async () => "", saveDraft: vi.fn(), consumePrefill: () => {}, send: vi.fn(async () => true), set: vi.fn(),
  openTabs: async () => [], setEnsemble: vi.fn(), setResearch: () => {}, setChatMode: vi.fn(), setInteractionMode: vi.fn(), setMode: vi.fn(), attach: vi.fn(), detach: vi.fn(), ...o,
});
const base = { conv: undefined, session: { running: false, queue: [] }, skills: [], models: [{ id: "m1", name: "M1" }], modelsLoaded: true, attachments: [], mode: "ask", thinking: "off" };
/** A composer over state the test can change. */
async function composer(o: object = {}, calls: object = {}) {
  let put: (o: object) => void = () => {};
  const c = fake(calls);
  const Host = () => { const [s, set] = useState<object>({ ...base, ...o }); put = (n) => set((x) => ({ ...x, ...n })); return <Composer c={c as never} s={s as never} />; };
  await act(async () => { render(<Host />, root); });
  await settle();
  return { c, put: (n: object) => act(async () => { put(n); }) };
}
const type = async (v: string) => { await act(async () => { const ta = box(); ta.focus(); ta.value = v; ta.setSelectionRange(v.length, v.length); ta.dispatchEvent(new Event("input", { bubbles: true })); }); };

describe("the message box's menus", () => {
  it("picking a row puts the keyboard back on the button, not on the page", async () => {
    const { c } = await composer();
    const mode = must(root.querySelector<HTMLElement>('[aria-label^="Mode:"]'));
    await press(mode);
    expect(at().getAttribute("role")).toBe("menuitemradio");
    await press(at());
    expect(c.setChatMode).toHaveBeenCalled();
    expect(root.querySelector('[role="menu"]')).toBeNull();
    expect(at()).toBe(mode);
  });

  it("Back in Add keeps the keyboard in the menu, and an attachment being read leaves it in the message box", async () => {
    const { put } = await composer();
    const add = button("Add");
    await press(add);
    await press(button("Add context"));
    await press(button("Back"));
    expect(byLabel("Add to this message").contains(at())).toBe(true);
    await key("Escape");
    expect(at()).toBe(add);
    await put({ attaching: "page" });
    expect(at()).toBe(box());
  });

  it("the / list's rows are not Tab stops that do nothing, and All, Mine and Team answer Enter", async () => {
    await composer({ skills: [{ id: "a", name: "triage", source: "team:halden" }, { id: "b", name: "tidy", source: "profile" }] });
    await type("/");
    const rows = [...root.querySelectorAll<HTMLElement>('.slash [role="option"]')];
    expect(rows.length).toBeGreaterThan(1);
    expect(rows.every((r) => r.tabIndex === -1)).toBe(true);
    const filters = [...root.querySelectorAll<HTMLElement>(".ag-slash-filter button")];
    expect(filters.map((f) => f.textContent)).toEqual(["All", "Mine", "Team"]);
    await press(must(filters[2]));
    expect(filters[2]?.getAttribute("aria-pressed")).toBe("true");
    expect(root.querySelectorAll('.slash [role="option"]').length).toBeLessThan(rows.length);
  });
});

describe("what goes away above the message box", () => {
  it("the last attachment, a removed queued message and a dismissed notice hand the keyboard to the message box", async () => {
    const { put } = await composer({ attachments: [{ kind: "file", label: "a.txt", text: "x" }], ensemble: true });
    const x = must(root.querySelector<HTMLElement>(".chips .mini-chip-x"));
    x.focus();
    await put({ attachments: [] });
    await settle();
    expect(at()).toBe(box());

    byLabel("Turn Double-check off").focus();
    await put({ ensemble: false });
    await settle();
    expect(at()).toBe(box());

    await put({ conv: { id: "x", items: [] }, runs: {}, slots: { limit: 2, running: 1, queued: 0 }, session: { running: true, queue: [{ id: "q1", text: "then tag them" }] } });
    byLabel("Remove queued message: then tag them").focus();
    await put({ session: { running: true, queue: [] } });
    await settle();
    expect(at()).toBe(box());
  });

  it("does not take the keyboard from where the person moved it", async () => {
    const { put } = await composer({ ensemble: true });
    byLabel("Turn Double-check off").focus();
    const mode = must(root.querySelector<HTMLElement>('[aria-label^="Mode:"]'));
    mode.focus();
    await put({ ensemble: false });
    await settle();
    expect(at()).toBe(mode);
  });

  it("does not take the keyboard from the shell when a notice goes while the person is elsewhere in Mini", async () => {
    const { put } = await composer({ ensemble: true });
    byLabel("Turn Double-check off").focus();
    const away = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    try {
      await put({ ensemble: false });
      await settle();
      expect(at()).not.toBe(box());
    } finally { away.mockRestore(); }
  });

  it("a queued message keeps the keyboard while it is moved down, more than once", async () => {
    const Host = () => {
      const [ids, set] = useState(["a", "b", "c"]);
      const c = { moveQueuedMessage: (id: string, d: number) => set((x) => { const n = x.filter((y) => y !== id); n.splice(x.indexOf(id) + d, 0, id); return n; }), updateQueuedMessage: vi.fn(), removeQueuedMessage: vi.fn(), stop: vi.fn() };
      return <Queue c={c as never} s={{ conv: { id: "x" }, runs: {}, slots: { limit: 2, running: 1, queued: 0 }, session: { running: true, queue: ids.map((id) => ({ id, text: id })) } } as never} />;
    };
    await act(() => render(<Host />, root));
    const order = () => [...root.querySelectorAll(".ag-queue-chip .t")].map((n) => n.textContent).join("");
    const chip = must(root.querySelector<HTMLElement>(".ag-queue-chip"));
    chip.focus();
    await key("ArrowDown", { altKey: true });
    expect(order()).toBe("bac");
    expect(at()).toBe(chip);
    await key("ArrowDown", { altKey: true });
    expect(order()).toBe("bca");
    expect(at()).toBe(chip);
    // With its own buttons: on the last step up the arrow turns off, and the row has the keyboard.
    await press(byLabel("Move up: a"));
    await press(byLabel("Move up: a"));
    expect(order()).toBe("abc");
    expect(at()).toBe(chip);
  });
});

// ---------------------------------------------------------------- the whole chat

function stub() {
  const data = new Map<string, unknown>();
  return {
    context: { workspace: "test" }, settings: {}, on: () => () => {},
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      return { actions: [] };
    },
    capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] }, activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
}
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

/** The chat page with three saved chats, the first of them open. */
async function chat() {
  const c = new Controller(stub() as never, init);
  controllers.push(c);
  await c.load();
  for (const [i, title] of ["One", "Two", "Three"].entries()) {
    await c.store.saveConversation({ id: title, title, createdAt: 1, updatedAt: 10 - i, items: [{ kind: "user", id: `m-${title}`, text: `Hello from ${title}`, at: 1 }], history: [] } as never, { raw: true });
  }
  await act(async () => { c.set({ convs: await c.store.listConversations() }); await c.open("One"); render(<Chat c={c} />, root); });
  await settle(60);
  return c;
}
const rows = () => [...root.querySelectorAll<HTMLElement>(".ag-list .conv-open")];
const title = (el: Element) => el.closest(".row")?.querySelector(".t")?.textContent;

describe("the chat list", () => {
  it("is one Tab stop at the open chat; Up, Down, Home and End move between chats", async () => {
    await chat();
    expect(rows().map((r) => r.tabIndex)).toEqual([0, -1, -1]);
    must(rows()[0]).focus();
    await key("ArrowDown");
    expect(title(at())).toBe("Two");
    expect(rows().map((r) => r.tabIndex)).toEqual([-1, 0, -1]);
    expect(byLabel("Actions for chat Two").tabIndex).toBe(0);
    expect(byLabel("Actions for chat One").tabIndex).toBe(-1);
    await key("End");
    expect(title(at())).toBe("Three");
    // The first row is the heading over the chats, which folds them.
    await key("Home");
    expect(at().getAttribute("aria-expanded")).toBe("true");
    await key("ArrowDown");
    expect(title(at())).toBe("One");
  });

  it("a chat's menu has arrow keys and gives the keyboard back; rename keeps it on the chat; a deleted chat passes it on", async () => {
    await chat();
    const more = byLabel("Actions for chat Two");
    await press(more);
    expect(at().textContent).toContain("Pin");
    await key("ArrowDown");
    expect(at().textContent).toContain("Rename");
    await key("Escape");
    expect(document.querySelector(".rowmenu")).toBeNull();
    expect(at()).toBe(more);

    await press(more);
    await press(button("Rename"));
    expect(at().getAttribute("aria-label")).toBe("Chat name");
    await key("Escape");
    expect(title(at())).toBe("Two");

    await press(byLabel("Actions for chat Two"));
    await press(button("Delete…"));
    await settle(40);
    await press(button("Delete chat"));
    await vi.waitFor(async () => { await settle(); expect(rows().map(title)).toEqual(["One", "Three"]); }, 4000);
    expect(title(at())).toBe("Three");
  });

  it("on a narrow screen takes the keyboard when its button opens it, and Escape closes it and gives it back", async () => {
    setWidth(600);
    await chat();
    await press(byLabel("Show chats"));
    expect(title(at())).toBe("One");
    await key("Escape");
    expect(root.querySelector(".ag-list")).toBeNull();
    expect(at()).toBe(byLabel("Show chats"));
  });
});

describe("over and beside the chat", () => {
  it("Cancel and Escape while editing a sent message go back to its pencil", async () => {
    await chat();
    await press(byLabel("Edit and resend this message"));
    expect(at().tagName).toBe("TEXTAREA");
    await key("Escape");
    expect(at()).toBe(byLabel("Edit and resend this message"));
    await press(at());
    await press(button("Cancel"));
    expect(at()).toBe(byLabel("Edit and resend this message"));
  });

  it("Escape in the side question goes back to the More button that opened it", async () => {
    await chat();
    const more = must(root.querySelector<HTMLElement>('.ag-topbar [aria-label="More"]'));
    await press(more);
    await press(button("Side question"));
    expect(at().getAttribute("aria-label")).toBe("Side question");
    await key("Escape");
    expect(root.querySelector(".ag-aside")).toBeNull();
    expect(at()).toBe(more);
  });

  it("Details over a narrow chat takes the keyboard, and closing it gives it back", async () => {
    setWidth(700);
    await chat();
    const details = byLabel("Details");
    await press(details);
    await settle(120);
    expect(at().getAttribute("role")).toBe("tab");
    await key("Escape");
    expect(root.querySelector(".ag-inspector")).toBeNull();
    expect(at()).toBe(details);
    await press(details);
    await settle(60);
    await press(byLabel("Close inspector"));
    expect(at()).toBe(details);
  });
});

// ---------------------------------------------------------------- cards, files, memory

const waiting: Step = { id: "s", request: "r", kind: "tool", title: "Ask", status: "waiting", startedAt: 1 };

describe("cards the person answers", () => {
  it("an answered question hands the keyboard to the message box", async () => {
    const c = { state: { conv: { id: "x" }, runs: {} }, mini: { settings: {} } };
    await act(() => render(<><AskCard c={c as never} step={{ ...waiting, virtual: "ask", ask: { prompt: "Which?", choices: [{ id: "a", label: "Red" }, { id: "b", label: "Blue" }] } } as never} /><textarea id="ag-input" /></>, root));
    await press(button("Blue"));
    expect(root.textContent).toContain("Answered.");
    expect(at()).toBe(box());
  });

  it("Escape in No, do this instead goes back to its button", async () => {
    const step = { ...waiting, action: "fixture.read.v1" };
    const c = { state: { conv: { id: "x" }, runs: { run: { status: "waiting", steps: [step] } } }, session: { snapshot: { running: true, runId: "run" }, stop: vi.fn(), idle: async () => {} }, send: vi.fn(), addPermissionRule: vi.fn() };
    await act(() => render(<RequestCard c={c as never} step={step} runId="run" />, root));
    await press(button("No, do this instead…"));
    expect(at().tagName).toBe("INPUT");
    await key("Escape");
    expect(at()).toBe(button("No, do this instead…"));
  });
});

it("the file tree is one Tab stop that follows the arrow keys", async () => {
  const lists: Record<string, unknown[]> = { "": [{ name: "src", kind: "dir" }, { name: "a.ts", kind: "file" }, { name: "b.ts", kind: "file" }], src: [{ name: "main.ts", kind: "file" }] };
  const c = { mini: { invoke: async (_: string, i: { path?: string }) => ({ status: "ok", output: { entries: lists[i.path ?? ""] } }), ui: { openView() {} } } };
  await act(() => { render(<FilesTree c={c as never} />, root); });
  await settle();
  const tree = () => [...root.querySelectorAll<HTMLElement>(".ag-tree-row")];
  const stops = () => tree().filter((r) => r.tabIndex === 0).map((r) => r.textContent);
  expect(stops()).toEqual(["src"]);
  must(tree()[0]).focus();
  await key("ArrowRight");
  await key("ArrowDown");
  expect(at().textContent).toBe("main.ts");
  expect(stops()).toEqual(["main.ts"]);
  // The folder closed with the keyboard inside it: the tree still has its one stop.
  await press(byLabel("Collapse all folders"));
  expect(stops()).toHaveLength(1);
});

it("pressing Undo in Memory leaves the keyboard on the open tab, not on the page", async () => {
  const Host = () => {
    const [undo, set] = useState(true);
    const c = { mini: { settings: {}, updateSettings: async () => {} }, closeMemory() {}, undoMemory: async () => set(false) };
    return <MemorySheet c={c as unknown as Controller} s={{ memory: { open: true, loading: false, items: [], files: [], commits: [], personWide: true, ctx: {}, notice: undo ? "Forgotten." : "Put back.", undo: undo || undefined }, convs: [] } as unknown as UiState} />;
  };
  await act(() => render(<Host />, root));
  await settle();
  await press(button("Undo"));
  expect(at().getAttribute("role")).toBe("tab");
});

it("forgetting a note goes to the next one, and leaving an edit goes back to Edit", async () => {
  const now = Date.now() - 1000;
  const item = (id: string) => ({ id, type: "fact", text: `Note ${id}`, scope: "workspace", author: "person", source: { kind: "sheet", at: now }, chats: [], origin: {}, createdAt: now, updatedAt: now, validFrom: now, uses: 0, importance: 3, status: "active", pinned: false }) as unknown as MemoryItem;
  const closeMemory = vi.fn();
  const Host = () => {
    const [items, set] = useState(["a", "b", "c"].map(item));
    const c = { mini: { settings: {}, updateSettings: async () => {} }, closeMemory, exportMemory: async () => "", openMemoryInNotes() {}, forgetMemory: async (id: string) => set((x) => x.filter((i) => i.id !== id)) };
    return <MemorySheet c={c as unknown as Controller} s={{ memory: { open: true, loading: false, items, files: [], commits: [], personWide: true, ctx: {} }, convs: [] } as unknown as UiState} />;
  };
  await act(() => render(<Host />, root));
  await settle();
  await press(byLabel("Edit: Note b"));
  expect(at().tagName).toBe("INPUT");
  expect(at().getAttribute("aria-label")).toBe("Change this note");
  await press(button("Cancel"));
  expect(at()).toBe(byLabel("Edit: Note b"));
  // Escape leaves the change first, and the sheet stays; only the next one closes it.
  await press(byLabel("Edit: Note b"));
  await key("Escape");
  expect([at() === byLabel("Edit: Note b"), closeMemory.mock.calls.length]).toEqual([true, 0]);
  expect(document.body.textContent).toContain("Note b");
  await key("Escape");
  expect(closeMemory).toHaveBeenCalledTimes(1);
  await press(byLabel("Forget: Note b"));
  expect(at().closest(".mem-item")?.textContent).toContain("Note c");
  await press(byLabel("Forget: Note c"));
  expect(at().closest(".mem-item")?.textContent).toContain("Note a");
  await press(byLabel("Forget: Note a"));
  expect(at().getAttribute("role")).toBe("tab");
});

it("code wider than the chat can be scrolled with the keyboard; code that fits is no Tab stop", async () => {
  const wide = vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(900);
  const room = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
  try {
    await act(() => render(<Markdown text={"```ts\nconst a = 1;\n```"} />, root));
    await settle();
    expect(must(root.querySelector<HTMLElement>(".md-pre")).tabIndex).toBe(0);
    wide.mockReturnValue(300);
    await act(() => render(<Markdown text={"```ts\nconst b = 2;\n```"} />, root));
    await settle();
    expect(root.querySelector(".md-pre")?.hasAttribute("tabindex")).toBe(false);
  } finally { wide.mockRestore(); room.mockRestore(); }
});

/** Every box holds this much more than it shows, for as long as `fn` runs. */
const tall = async (fn: (fits: () => void) => Promise<void>) => {
  const all = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(900);
  const seen = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(150);
  try { await fn(() => { all.mockReturnValue(100); }); } finally { all.mockRestore(); seen.mockRestore(); }
};

it("a checklist longer than its box can be scrolled with the keyboard; one that fits is no Tab stop", () => tall(async (fits) => {
  const items = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, text: `Task ${i}`, status: "pending" })) as TodoItem[];
  await act(() => render(<TodoList items={items(30)} />, root));
  await settle();
  const list = byLabel("Checklist");
  expect([list.tagName, list.tabIndex]).toEqual(["UL", 0]);
  // Folded and opened again it is another list.
  await press(button("Checklist"));
  await press(button("Checklist"));
  expect(byLabel("Checklist").tabIndex).toBe(0);
  fits();
  await act(() => render(<TodoList items={items(2)} />, root));
  await settle();
  expect(root.querySelector("ul")?.hasAttribute("tabindex")).toBe(false);
}));

it("the words of a message to a bot that was not confirmed can be scrolled with the keyboard", async () => {
  const conv = { id: "b", title: "Scout", bot: {}, items: [] };
  await act(() => render(<RecoveryBanner c={{} as never} s={{ conv, sessions: {}, failedSend: { id: "q", text: "Book the room" } } as never} conv={conv as never} />, root));
  const quote = byLabel("Your message to Scout");
  expect([quote.tagName, quote.tabIndex]).toEqual(["BLOCKQUOTE", 0]);
});

it("a check in a bot's chat that is settled hands the keyboard to the message box", async () => {
  const conv = { id: "b", title: "Scout", bot: {}, items: [] };
  const Host = () => {
    const [kept, set] = useState(true);
    const c = { restoreFailedSend: async () => set(false) };
    return <><RecoveryBanner c={c as never} s={{ conv, sessions: {}, ...(kept ? { failedSend: { id: "q", text: "Book the room" } } : {}) } as never} conv={conv as never} /><textarea id="ag-input" /></>;
  };
  await act(() => render(<Host />, root));
  await press(button("Restore to composer"));
  expect(at()).toBe(box());
});

it("a memory search says how many notes it found", async () => {
  const now = Date.now() - 1000;
  const items = ["tea", "teapot", "coffee", "milk"].map((id) => ({ id, type: "fact", text: id, scope: "workspace", author: "person", source: { kind: "sheet", at: now }, chats: [], origin: {}, createdAt: now, updatedAt: now, validFrom: now, uses: 0, importance: 3, status: "active", pinned: false }) as unknown as MemoryItem);
  const c = { mini: { settings: {}, updateSettings: async () => {} } };
  await act(() => render(<MemorySheet c={c as unknown as Controller} s={{ memory: { open: true, loading: false, items, files: [], commits: [], personWide: true, ctx: {} }, convs: [] } as unknown as UiState} />, root));
  const find = byLabel("Find a remembered item") as HTMLInputElement;
  await act(async () => { find.value = "tea"; find.dispatchEvent(new Event("input", { bubbles: true })); });
  expect([...document.querySelectorAll('[role="status"]')].map((x) => x.textContent)).toContain("2 notes found");
});

describe("the Changes pane", () => {
  const file = (path: string) => ({ path, index: ".", worktree: "M", staged: false, unstaged: true, untracked: false, conflicted: false });
  const pane = async () => {
    let paths = ["a.ts", "b.ts", "c.ts"];
    const c = {
      state: { conv: { id: "x" } }, mini: { ui: { openView() {} } }, gitRepo: () => ({ repo: "/r" }), openTerminalHere() {},
      gitChanges: async () => ({ status: { repo: "/r", branch: "main", head: "a", upstream: null, ahead: 0, behind: 0, clean: false, files: paths.map(file) }, diff: { files: paths.map((path) => ({ path, additions: 1, deletions: 0, binary: false })), patch: null, truncated: false, additions: 1, deletions: 0, staged: false, base: null } }),
      gitStage: async ([p]: string[]) => { paths = paths.filter((x) => x !== p); }, gitDiscard: async ([p]: string[]) => { paths = paths.filter((x) => x !== p); },
    };
    await act(async () => { render(<ChangesPane c={c as never} s={{ conv: { id: "x" }, sessions: {}, runs: {} } as never} />, root); });
    await settle();
  };
  it("staging a file goes on to the next one", async () => {
    await pane();
    await press(byLabel("Stage b.ts"));
    expect(root.querySelectorAll(".ag-change")).toHaveLength(2);
    expect(at().title).toBe("c.ts");
  });

  it("Discard asks where the keyboard is: Escape goes back to the file, Discard goes on to the next", async () => {
    await pane();
    await press(byLabel("Discard changes to b.ts"));
    expect(at().closest('[role="alertdialog"]')).toBeTruthy();
    expect(at().textContent).toBe("Cancel");
    await key("Escape");
    expect(root.querySelector('[role="alertdialog"]')).toBeNull();
    expect(at()).toBe(byLabel("Discard changes to b.ts"));
    await press(at());
    await press(button("Discard"));
    expect(root.querySelectorAll(".ag-change")).toHaveLength(2);
    expect(at().title).toBe("c.ts");
  });
});

describe("small things over the thread", () => {
  it("Escape closes Find from any of its buttons, and typing goes on in the message box", async () => {
    await act(() => render(<><FindInChat target={() => root} chatId="x" /><textarea id="ag-input" /></>, root));
    await key("/");
    await settle(40);
    byLabel("Close find").focus();
    await key("Escape");
    expect(root.querySelector(".ag-find")).toBeNull();
    expect(at()).toBe(box());
  });

  it("Jump to latest hands the keyboard to the message box as it goes", async () => {
    const el = document.createElement("div");
    for (const [k, v] of [["scrollHeight", 4000], ["clientHeight", 300], ["scrollTop", 0]] as const) Object.defineProperty(el, k, { configurable: true, writable: true, value: v });
    await act(() => render(<><JumpToLatest target={() => el} /><textarea id="ag-input" /></>, root));
    await press(must(root.querySelector<HTMLElement>(".ag-jump-latest")));
    expect(root.querySelector(".ag-jump-latest")).toBeNull();
    expect(at()).toBe(box());
  });

  it("picking a chat in the side panel's switcher puts the keyboard back on it", async () => {
    const c = { open: vi.fn(), newChat: vi.fn() };
    const s = { convs: [{ id: "a", title: "One", updatedAt: 2 }, { id: "b", title: "Two", updatedAt: 1 }], conv: { id: "a", title: "One" }, sessions: {}, runs: {} };
    await act(() => render(<PanelSwitcher c={c as never} s={s as never} />, root));
    const switcher = must(root.querySelector<HTMLElement>(".ag-switch-btn"));
    await press(switcher);
    await key("ArrowDown");
    await press(at());
    expect(c.open).toHaveBeenCalledWith("b");
    expect(at()).toBe(switcher);
  });
});
