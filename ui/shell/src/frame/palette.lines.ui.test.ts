// @vitest-environment happy-dom
// Finding lines in the launcher, as a person does: words in quotes list the lines that have them under their file, Return opens
// the file at that line, and the Actions menu copies it. Typing only ever reads.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, contexts, layout, paletteOpen, toasts } from "../state/store";
import { dispatchPalettePayload, paletteSession } from "../state/desktopBridge";
import { openedList } from "../state/openedLately";
import { Palette } from "./Palette";
import { must } from "../testSupport";

const FILES = "dev.mini.files", EDITOR = "dev.mini.editor", NOTES = "dev.mini.notes";
const A = (id: string, appId: string, sideEffect = "none") => ({ id, appId, appName: appId.slice(9), title: id, sideEffect, input: { type: "object", properties: {} } });
const ACTIONS = [A("files.list.v1", FILES), A("files.read.v1", FILES), A("files.search.v1", FILES), A("files.trash.v1", FILES, "local"), A("notes.search.v1", NOTES), A("notes.get.v1", NOTES), A("teamboard.tasks.list.v1", "dev.mini.teamboard"), A("notes.create.v1", NOTES, "local")];
const TEXT: Record<string, string> = {
  "plans/garden.md": ["# Garden", "", "Ask about the terrace", "", ...Array.from({ length: 6 }, (_, i) => `Terrace step ${i + 1}`)].join("\n"),
  "terrace.md": "The terrace is booked",
};
const NOTE = { id: "n1", title: "Party", text: "Party\nWe need the terrace" };
let slow = 0;
const calls: { action: string; input: Record<string, unknown> }[] = [];
const asked = (id: string) => calls.filter((c) => c.action === id).map((c) => c.input);
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => ACTIONS, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), usage: async () => ({ enabled: true, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "",
    invoke: async (r: { action: string; input: Record<string, unknown> }) => {
      calls.push({ action: r.action, input: r.input });
      const ok = (output: unknown) => ({ status: "ok", invocation: "i", output });
      const q = String(r.input.query ?? "").toLowerCase(), path = String(r.input.path ?? "");
      if (r.action === "files.list.v1") return ok({ entries: path ? [] : [{ path: "plans", name: "plans", kind: "dir" }, { path: "terrace.md", name: "terrace.md", kind: "file", size: 30 }] });
      if (r.action === "files.search.v1") { if (slow) await new Promise((x) => setTimeout(x, slow)); return ok({ results: Object.keys(TEXT).filter((p) => p.startsWith(path) && TEXT[p]?.toLowerCase().includes(q)).map((p) => ({ path: p, kind: "file", size: 9, match: "text" })), truncated: path === "plans" }); }
      if (r.action === "files.read.v1") return ok({ path, size: 9, preview: { kind: "text", size: 9, content: TEXT[path] ?? "" } });
      if (r.action === "notes.search.v1") return ok({ notes: NOTE.text.toLowerCase().includes(q) ? [NOTE] : [] });
      if (r.action === "notes.get.v1") return ok({ note: NOTE });
      if (r.action === "teamboard.tasks.list.v1") return ok({ tasks: [{ id: "t1", title: "Book it", notes: "the terrace, please" }, { id: "t2", title: "Terrace and the garden" }] });
      return ok({});
    } } };
});
vi.mock("../state/desktopBridge", async (orig) => ({ ...(await orig<typeof import("../state/desktopBridge")>()), dispatchPalettePayload: vi.fn(), closeFloatingPalette: vi.fn() }));
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } });

let root: HTMLElement;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const field = () => must(root.querySelector<HTMLInputElement>('input[aria-label="Search, open or ask"]'));
const heads = () => [...root.querySelectorAll('[data-group^="lines:"]')].map((g) => g.getAttribute("aria-label"));
const under = (key: string) => [...root.querySelectorAll(`[data-group="lines:${key}"] [role="option"]`)].map((x) => x.textContent);
const titles = () => [...root.querySelectorAll('[role="option"] .a')].map((x) => x.textContent);
const selected = () => root.querySelector('#pal-list [aria-selected="true"]')?.textContent;
const type = async (text: string, ms = 320) => { const el = field(); el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); await flush(ms); };
const key = async (k: string, o: KeyboardEventInit = {}) => { const el = document.activeElement ?? field(); await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await flush(10); };
const open = async (typed: string, standalone = false) => { act(() => render(h(Palette, { standalone }), root)); await flush(20); await type(typed); };

beforeEach(() => {
  calls.length = 0; slow = 0; localStorage.clear(); openedList.value = []; toasts.value = [];
  root = document.createElement("div"); document.body.append(root);
  apps.value = [app(FILES, "Files"), app(EDITOR, "Editor"), app(NOTES, "Notes")] as unknown as typeof apps.value;
  contexts.value = { active: { workspace: "ws" }, local: [], accounts: [], orgs: [] } as never;
  layout.value = { mode: 1, items: [] };
  paletteSession.value = { ...paletteSession.value, seq: 1 };
  paletteOpen.value = true;
  vi.mocked(dispatchPalettePayload).mockClear();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

describe("lines in files and notes", () => {
  it("lists the lines with the words in quotes under their file, at most five of each, each with its number and the match marked", async () => {
    await open('"terrace"');
    expect(heads()).toEqual(["plans/garden.md", "terrace.md", "Party · Note"]);
    expect(under("file:plans/garden.md").map((t) => t?.replace(/↵$/, ""))[0]).toMatch(/^Line 3Ask about the terrace/);
    expect(under("file:plans/garden.md")).toHaveLength(5);
    expect(root.querySelector('[data-group="lines:file:plans/garden.md"] mark')?.textContent).toBe("terrace");
    expect(selected()).toContain("Ask about the terrace");
    expect(asked("files.read.v1").every((i) => i.trackRecent === false)).toBe(true);
    expect(calls.some((c) => /create|trash/.test(c.action))).toBe(false);
  });
  it("Show more lines lists the rest and leaves the selection where the person was", async () => {
    await open('"terrace"');
    const reads = asked("files.read.v1").length;
    const more = [...root.querySelectorAll<HTMLElement>('[role="option"]')].find((x) => x.textContent?.includes("Show more lines"));
    await act(async () => { must(more).click(); });
    await flush(60);
    expect(under("file:plans/garden.md")).toHaveLength(7);
    expect(titles()).not.toContain("Show more lines");
    expect(selected()).toContain("We need the terrace");
    expect(asked("files.read.v1")).toHaveLength(reads); // what was read already is not read again
  });
  it("words in quotes keep only the notes and tasks that have exactly them, asked for without the quotes", async () => {
    await open('"the terrace"');
    expect(titles()).toContain("Book it");
    expect(titles()).not.toContain("Terrace and the garden");
    expect(asked("teamboard.tasks.list.v1").at(-1)?.query).toBe("the terrace");
  });
  it("Return opens the file at the line, and what is remembered is the file", async () => {
    await open('"about the terrace"');
    await key("Enter");
    expect(layout.value.items.map((i) => [i.appId, i.params])).toEqual([[EDITOR, { path: "plans/garden.md", line: 3 }]]);
    expect(openedList.value.map((o) => [o.id, o.title])).toEqual([[`file:${FILES}:plans/garden.md`, "garden.md"]]);
  });
  it("the floating launcher asks the main window to open it there", async () => {
    await open('"about the terrace"', true);
    await key("Enter");
    expect(vi.mocked(dispatchPalettePayload)).toHaveBeenCalledWith({ kind: "view", appId: EDITOR, params: { path: "plans/garden.md", line: 3 } });
  });
  it("Actions are about the line: copy it, copy where it is, open it beside, send it, and nothing that changes the file", async () => {
    await open('"about the terrace"');
    await key("k", { ctrlKey: true });
    const menu = root.textContent ?? "";
    for (const t of ["Open in the Editor", "Copy the line", "Copy path and line number", "Open beside", "Show in Files", "Send to…"]) expect(menu).toContain(t);
    for (const t of ["Move to Trash", "Rename…", "Give it a word"]) expect(menu).not.toContain(t);
  });
  it("in files, the words need no quotes, and a file called by them comes before the lines", async () => {
    await open("in files terrace");
    expect(field().value).toBe("terrace");
    expect(heads()).toEqual(["plans/garden.md", "terrace.md"]);
    expect(titles()[0]).toBe("terrace.md");
    expect(titles().filter((t) => t === "garden.md")).toEqual([]);
  });
  it("says what was not looked through, and when nothing has the words", async () => {
    await open('"terrace"');
    expect(root.textContent).toContain("Not everything in plans was looked through");
    await type('"zebra crossing"');
    expect(root.textContent).toContain("No line in your files and notes has “zebra crossing”.");
    await type('"terrace" in nowhere');
    expect(root.textContent).toContain("There is no folder called “nowhere” in this workspace.");
  });
  it("typing on stops the old search and keeps what still fits", async () => {
    await open("ter");
    slow = 120;
    await type('"terr', 210);
    await type('"terrace is', 60);
    await flush(600);
    expect(heads()).toEqual(["terrace.md"]);
    expect(asked("files.read.v1").filter((i) => i.path === "plans/garden.md")).toEqual([]);
  });
  it("plain words are searched for as before", async () => {
    await open("terrace");
    expect(heads()).toEqual([]);
    expect(asked("files.list.v1")).toEqual([]);
    expect(titles()).toContain("Terrace and the garden");
  });
});
