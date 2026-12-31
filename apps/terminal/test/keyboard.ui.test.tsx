// @vitest-environment happy-dom
// The Terminal by keyboard: out of the terminal, along the tabs, the dividers, the pickers and the dialogs, with the
// keyboard always somewhere sensible afterwards.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { LiveHooks } from "../src/live";

const fixture = vi.hoisted(() => ({
  panes: new Map<string, LiveHooks>(),
  /** The session the terminal's own field was last given the keyboard for. */
  took: vi.fn<(id: string) => void>(),
  sessions: [] as { id: string; customName: string; status: string }[],
  layout: undefined as unknown,
  /** Stands in for a host that will not start a shell. */
  refuse: null as (() => Promise<void>) | null,
}));
vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", settings: {}, view: { slot: "pane" }, visible: true,
    wsUrl: () => "ws://127.0.0.1:1", on: () => () => {}, handle: () => () => {},
    onActive: (notify: (value: boolean) => void) => { notify(true); return () => {}; },
    pty: {
      snapshot: async () => ({ text: "" }), rename: async () => {}, spawn: async () => { if (fixture.refuse) { await fixture.refuse(); throw new Error("no shell"); } fixture.sessions = [...fixture.sessions, { id: "new", customName: "Shell new", status: "running" }]; return { id: "new" }; }, list: async () => [...fixture.sessions],
      kill: async (id: string) => { fixture.sessions = fixture.sessions.filter((s) => s.id !== id); },
      keep: async () => ({ mode: "off", available: true, forcedByEnvironment: false }), setKeep: async (mode: string) => ({ mode }),
    },
    kv: { get: async (key: string) => (key === "layout/v1" ? fixture.layout : undefined), set: async () => {}, delete: async () => {} },
    actions: { list: async () => [] }, intents: { send: async () => ({ ok: true }) },
    ui: { setTitle: () => {}, toast: () => {}, toastError: () => {} }, updateSettings: async () => {},
  },
}));
vi.mock("../src/live", async (actual) => {
  const m = await actual<typeof import("../src/live")>();
  class Pane {
    id = "";
    shown = false;
    field = document.createElement("textarea");
    constructor(host: HTMLElement, private o: { hooks: LiveHooks }) { host.append(this.field); }
    bind(id: string) { this.id = id; this.field.id = `term-${id}`; fixture.panes.set(id, this.o.hooks); }
    term = { getSelection: () => "", cols: 80, rows: 24 };
    clear() {} fullText() { return ""; } insert() {} type() {} preloadFind() {} clearFind() {} place() {} safeFit() {} scheduleFit() {}
    show(focus = true) { this.shown = true; if (focus) this.focus(); }
    hide() { this.shown = false; }
    focus() { this.field.focus(); fixture.took(this.id); }
    dispose() { this.field.remove(); fixture.panes.delete(this.id); }
  }
  return { ...m, LiveSession: Pane };
});
vi.mock("../src/ptylink", () => ({ PtyLink: class {} }));

const { App } = await import("../src/App");
const { SnippetPicker } = await import("../src/SnippetPicker");
const { HistoryPicker } = await import("../src/HistoryPicker");
const { ProfileDialog } = await import("../src/ProfileDialog");
const { AgentCommandsDialog } = await import("../src/AgentCommandsDialog");
const { ChatView } = await import("../src/ChatView");
const { parseAgent } = await import("../src/agents");

let root: HTMLElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  fixture.sessions = ["one", "two", "three"].map((id) => ({ id, customName: `Shell ${id}`, status: "running" }));
  fixture.layout = undefined;
  fixture.refuse = null;
  // The kit's trap looks only at controls that are drawn; happy-dom draws none.
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
});
afterEach(async () => {
  await act(async () => { render(null, root); });
  root.remove();
  fixture.panes.clear(); fixture.took.mockClear();
  vi.restoreAllMocks(); vi.useRealTimers();
});

const at = () => document.activeElement as HTMLElement;
const press = (key: string, more: KeyboardEventInit = {}) =>
  act(async () => { at().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more })); });
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
const tabs = () => [...root.querySelectorAll<HTMLElement>('[role="tab"]')];
const text = (label: string, within: ParentNode = document) => {
  const el = [...within.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim() === label);
  if (!el) throw new Error(`No button ${label}`);
  return el;
};
const startApp = async () => {
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(fixture.panes.has("one")).toBe(true));
  await settle();
};
const leave = () => act(async () => { fixture.panes.get("one")?.onShortcut?.("leave"); });

describe("out of the terminal and along its tabs", () => {
  it("leaves the terminal for the active tab, and Enter goes back in", async () => {
    await startApp();
    expect(at().id).toBe("term-one");
    await leave();
    expect(at()).toBe(tabs()[0]);
    await press("Enter");
    expect(at().id).toBe("term-one");
  });

  it("is one Tab stop: the arrows move along it without opening anything, Space opens", async () => {
    await startApp();
    expect(tabs().map((t) => t.tabIndex)).toEqual([0, -1, -1]);
    await leave();
    await press("ArrowRight");
    expect(at()).toBe(tabs()[1]);
    expect(tabs().map((t) => [t.tabIndex, t.parentElement?.querySelector<HTMLElement>(".tclose")?.tabIndex])).toEqual([[-1, -1], [0, 0], [-1, -1]]);
    expect(tabs().some((t) => t.querySelector("button"))).toBe(false); // a tab with a control in it hides the control from a screen reader
    expect(tabs()[0]?.getAttribute("aria-selected")).toBe("true");
    await press("End");
    expect(at()).toBe(tabs()[2]);
    await press(" ");
    expect(tabs()[2]?.getAttribute("aria-selected")).toBe("true");
    expect(at().id).toBe("term-three");
  });

  it("walks the Sessions list with the arrows as one Tab stop, and Enter opens the row", async () => {
    await startApp();
    const rows = () => [...root.querySelectorAll<HTMLElement>(".srow")];
    expect(rows().map((r) => r.tabIndex)).toEqual([0, -1, -1]);
    act(() => rows()[0]?.focus());
    await press("ArrowDown");
    expect(at()).toBe(rows()[1]);
    expect(rows().map((r) => r.tabIndex)).toEqual([-1, 0, -1]);
    await press("End");
    expect(at()).toBe(rows()[2]);
    await press("ArrowDown");
    expect(at()).toBe(rows()[2]);
    await press("Home");
    expect(at()).toBe(rows()[0]);
    act(() => at().blur());
    await settle();
    expect(rows().map((r) => r.tabIndex)).toEqual([0, -1, -1]);
  });

  it("reorders with Alt+Shift and an arrow, step after step, without being thrown into the terminal", async () => {
    await startApp();
    await leave();
    const moved = at();
    await press("ArrowRight", { altKey: true, shiftKey: true });
    await press("ArrowRight", { altKey: true, shiftKey: true });
    expect(tabs().map((t) => t.dataset.tabKey).indexOf(moved.dataset.tabKey)).toBe(2);
    expect(at().dataset.tabKey).toBe(moved.dataset.tabKey);
  });

  it("closes with Delete and stays in the row, on the tab that took the place", async () => {
    await startApp();
    await leave();
    await press("ArrowRight");
    await press("Delete");
    await settle();
    expect(tabs().map((t) => t.querySelector(".tlabel")?.textContent)).toEqual(["Shell one", "Shell three"]);
    expect(at()).toBe(tabs()[1]);
  });

  it("opens a tab's menu from the keyboard", async () => {
    await startApp();
    await leave();
    await press("F10", { shiftKey: true });
    expect(document.querySelector('[role="menu"]')?.textContent).toContain("Rename…");
  });

  it("shows the key that leaves in the terminal's own menu", async () => {
    await startApp();
    await act(async () => { fixture.panes.get("one")?.onContextMenu(10, 10); });
    const row = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => r.textContent?.startsWith("Go to the tabs"));
    expect(row?.textContent).toMatch(/Ctrl\+Shift\+X|⌘⇧X/);
    await act(async () => { row?.click(); });
    await settle();
    expect(at()).toBe(tabs()[0]);
  });
});

it("goes on to New session once the last session is closed", async () => {
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  fixture.sessions = fixture.sessions.slice(0, 1);
  await startApp();
  expect(at().id).toBe("term-one");
  await act(async () => { fixture.panes.get("one")?.onShortcut?.("closePane"); });
  await settle();
  expect(at()).toBe(text("New session", root));
});

it("keeps the keyboard on Try again when a shell will not start", async () => {
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  fixture.sessions = [];
  // A browser takes the keyboard from a button that is turned off; happy-dom leaves it there.
  fixture.refuse = async () => { await new Promise((r) => setTimeout(r, 10)); const b = at(); if (b.matches("button:disabled")) { b.removeAttribute("disabled"); b.blur(); b.setAttribute("disabled", ""); expect(at()).toBe(document.body); } };
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(root.querySelector('[role="alert"]')).toBeTruthy());
  await settle();
  for (let i = 0; i < 2; i++) {
    const again = text("Try again", root);
    expect(at()).toBe(again);
    await act(async () => { again.click(); });
    await settle();
  }
  expect(at()).toBe(text("Try again", root));
});

it("a divider is reached with Tab and moves with the arrows, keeping the keyboard", async () => {
  fixture.layout = { active: "t1", tabs: [{ key: "t1", name: "", focus: "one", layout: { kind: "split", dir: "row", ratio: 0.5, a: { kind: "pane", id: "one" }, b: { kind: "pane", id: "two" } } }] };
  await startApp();
  const divider = () => root.querySelector<HTMLElement>('[role="separator"]');
  expect(divider()?.tabIndex).toBe(0);
  await act(async () => { divider()?.focus(); });
  fixture.took.mockClear();
  await press("ArrowRight");
  await press("ArrowRight");
  expect(divider()?.getAttribute("aria-valuenow")).toBe("60");
  expect(at()).toBe(divider());
  expect(fixture.took).not.toHaveBeenCalled();
  await press("Enter");
  expect(divider()?.getAttribute("aria-valuenow")).toBe("50");
});

it("a divider made by a split comes before the terminals in the Tab order, since Tab does not leave a terminal", async () => {
  await startApp();
  await act(async () => { fixture.panes.get("one")?.onShortcut?.("splitRight"); });
  await settle();
  const divider = root.querySelector<HTMLElement>('[role="separator"]');
  expect(divider).toBeTruthy();
  const after = [...root.querySelectorAll<HTMLElement>('textarea[id^="term-"]')].map((t) => !!divider && !!(divider.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING));
  expect(after.length).toBeGreaterThan(1);
  expect(after).not.toContain(false);
});

it("a pane opened while a divider is dragged stays when the drag ends", async () => {
  fixture.layout = { active: "t1", tabs: [{ key: "t1", name: "", focus: "one", layout: { kind: "split", dir: "row", ratio: 0.5, a: { kind: "pane", id: "one" }, b: { kind: "pane", id: "two" } } }] };
  await startApp();
  const dividers = () => [...root.querySelectorAll<HTMLElement>('[role="separator"]')];
  const box = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 1000, height: 1000 } as DOMRect);
  const drag = (type: string, x: number, on: EventTarget = window) => act(async () => { on.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: 10, bubbles: true, cancelable: true })); });
  // As before: a drag alone moves it.
  await drag("pointerdown", 500, dividers()[0]);
  await drag("pointermove", 700);
  await drag("pointerup", 700);
  expect(dividers()[0]?.getAttribute("aria-valuenow")).toBe("70");
  await drag("pointerdown", 700, dividers()[0]);
  await drag("pointermove", 600);
  await act(async () => { fixture.panes.get("one")?.onShortcut?.("splitRight"); });
  await settle();
  expect(dividers()).toHaveLength(2);
  await drag("pointermove", 400);
  await drag("pointerup", 400);
  box.mockRestore();
  expect(dividers()).toHaveLength(2);
});

describe("the pickers over the terminal", () => {
  const three = ["a", "b", "c"].map((id) => ({ id, name: `Snippet ${id}`, text: `echo ${id}`, run: false }));

  it("deleting a snippet leaves the keyboard in the search field, so Escape still closes", async () => {
    const onClose = vi.fn();
    await act(async () => { render(<SnippetPicker snippets={three} ended={false} onPick={() => {}} onSave={() => {}} onClose={onClose} />, root); });
    const row = root.querySelectorAll<HTMLElement>('[role="option"]')[0];
    if (!row) throw new Error("No snippet");
    // Reached one by one, a button has to say which snippet it is about.
    expect([...row.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"))).toEqual(["Edit Snippet a", "Delete Snippet a"]);
    await act(async () => { text("Delete", row).focus(); at().click(); });
    expect(at().getAttribute("aria-label")).toBe("Search snippets");
    await press("Escape");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("only the chosen snippet's Edit and Delete are Tab stops, and Tab stays in the picker", async () => {
    await act(async () => { render(<><SnippetPicker snippets={three} ended={false} onPick={() => {}} onSave={() => {}} onClose={() => {}} /><button type="button">Behind</button></>, root); });
    const stops = () => [...root.querySelectorAll<HTMLElement>(".snipedit button")].map((b) => b.tabIndex);
    expect(stops()).toEqual([0, 0, -1, -1, -1, -1]);
    await press("ArrowDown");
    expect(stops()).toEqual([-1, -1, 0, 0, -1, -1]);
    const last = root.querySelectorAll<HTMLElement>('[role="option"]')[1]?.querySelectorAll("button")[1];
    await act(async () => { last?.focus(); });
    await press("Tab");
    expect(at().getAttribute("aria-label")).toBe("Search snippets");
  });

  it("Tab stays in Command history", async () => {
    await act(async () => { render(<><HistoryPicker search={() => ["ls"]} ended={false} onPick={() => {}} onClose={() => {}} /><button type="button">Behind</button></>, root); });
    const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    await act(async () => { at().dispatchEvent(tab); });
    expect(tab.defaultPrevented).toBe(true);
    expect(at().getAttribute("aria-label")).toBe("Search command history");
  });
});

describe("the dialogs keep the keyboard", () => {
  const profile = (id: string) => ({ id, name: `Profile ${id}`, shell: "", args: [], cwd: "", env: {}, scheme: "" as const });

  it("Terminal profiles: into the form's name, back to the row, and on to the next row after Delete", async () => {
    await act(async () => { render(<ProfileDialog profiles={[profile("a"), profile("b")]} onSave={() => {}} onClose={() => {}} />, root); });
    const rows = () => [...document.querySelectorAll<HTMLElement>(".prow")].filter((r) => r.querySelector("button"));
    expect([...(rows()[1]?.querySelectorAll("button") ?? [])].map((b) => b.getAttribute("aria-label"))).toEqual(["Edit Profile b", "Delete Profile b"]);
    await act(async () => { const edit = text("Edit", rows()[1]); edit.focus(); edit.click(); });
    expect((at() as HTMLInputElement).value).toBe("Profile b");
    await act(async () => { const back = text("Back"); back.focus(); back.click(); });
    expect(rows()[1]?.contains(at())).toBe(true);
    await act(async () => { const del = text("Delete", rows()[0]); del.focus(); del.click(); });
    expect(rows()).toHaveLength(1);
    expect(rows()[0]?.contains(at())).toBe(true);
    await act(async () => { const del = text("Delete", rows()[0]); del.focus(); del.click(); });
    expect(at().textContent?.trim()).toBe("New profile");
  });

  it("Agent commands: Add goes back to the field, Remove to the next row or the field", async () => {
    await act(async () => { render(<AgentCommandsDialog patterns={[{ pattern: "one", agent: null }, { pattern: "two", agent: null }]} onSave={() => {}} onClose={() => {}} />, root); });
    const field = () => document.querySelector<HTMLInputElement>('input[placeholder="my-agent"]');
    await act(async () => { const input = field(); if (input) { input.value = "three"; input.dispatchEvent(new Event("input", { bubbles: true })); } });
    await act(async () => { text("Add").focus(); document.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(at()).toBe(field());
    const removes = () => [...document.querySelectorAll<HTMLElement>(".prow button")];
    expect(removes()[0]?.getAttribute("aria-label")).toBe("Remove one");
    await act(async () => { removes()[0]?.focus(); at().click(); });
    expect(at()).toBe(removes()[0]);
    await act(async () => { at().click(); });
    await act(async () => { at().click(); });
    expect(removes()).toHaveLength(0);
    expect(at()).toBe(field());
  });

  it("Agent commands: removing the last row goes to the row above it, not to the fading copy of the removed one", async () => {
    const proto = HTMLElement.prototype as { animate?: unknown }, was = proto.animate;
    proto.animate = () => ({ cancel() {}, finish() {} });
    const box = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ x: 0, y: 0, left: 0, top: 0, right: 100, bottom: 20, width: 100, height: 20 } as DOMRect);
    try {
      await act(async () => { render(<AgentCommandsDialog patterns={[{ pattern: "one", agent: null }, { pattern: "two", agent: null }]} onSave={() => {}} onClose={() => {}} />, root); });
      const last = [...document.querySelectorAll<HTMLElement>(".prow button")][1];
      await act(async () => { last?.focus(); last?.click(); });
      expect(document.querySelector(".prow[data-exit]")).toBeTruthy();
      expect(at().closest(".prow")?.textContent).toContain("one");
    } finally { box.mockRestore(); proto.animate = was; }
  });
});

it("Chat: the conversation can be scrolled by keyboard, and answering goes on to the message field", async () => {
  vi.useFakeTimers();
  const type = vi.fn();
  await act(async () => {
    render(<ChatView agent={parseAgent({ id: "claude", status: "waiting", reason: "permission", rich: true })} ended={false} style={{}} onTerminal={() => {}}
      source={{ read: () => "> fix the tests\n\n⏺ I will run them first.\n", type }} />, root);
  });
  expect(root.querySelector<HTMLElement>(".chat-list")?.tabIndex).toBe(0);
  await act(async () => { const allow = text("Allow"); allow.focus(); allow.click(); });
  expect(type).toHaveBeenCalledWith("\r");
  expect(at().tagName).toBe("TEXTAREA");
});

it("on a phone's width Broadcast keeps its mark, and Find gives its room to the tabs and waits in More", async () => {
  const watching: ((w: number) => void)[] = [], tell = (w: number) => { for (const f of watching) f(w); };
  vi.stubGlobal("ResizeObserver", class {
    constructor(cb: (e: unknown[]) => void) { watching.push((w) => cb([{ target: root.querySelector(".term"), contentRect: { width: w } }])); }
    observe() {} unobserve() {} disconnect() {}
  });
  try {
    fixture.layout = { active: "t1", tabs: [{ key: "t1", name: "", focus: "one", broadcast: true, layout: { kind: "split", dir: "row", ratio: 0.5, a: { kind: "pane", id: "one" }, b: { kind: "pane", id: "two" } } }] };
    await startApp();
    const find = () => root.querySelector('.acts [aria-label^="Find in this session"]');
    expect(find()).not.toBeNull();
    await act(async () => { tell(378); });
    expect(root.querySelector(".acts .bcast")?.textContent).toBe("Broadcast");
    expect(find()).toBeNull();
    await act(async () => { root.querySelector<HTMLElement>('.acts [aria-label="More"]')?.click(); });
    const row = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => r.textContent?.startsWith("Find in this session"));
    await act(async () => { row?.click(); });
    await settle();
    expect(root.querySelector(".findbar")).not.toBeNull();
    await act(async () => { tell(600); });
    expect(find()).not.toBeNull();
  } finally { vi.unstubAllGlobals(); }
});
