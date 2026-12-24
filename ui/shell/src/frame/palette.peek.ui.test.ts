// @vitest-environment happy-dom
// The found thing itself beside the launcher's list: read after the selection rests, only while the side is on screen, only
// through read-only actions, and forgotten when the launcher closes or Mini locks.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { protection } from "../state/lock";
import { apps, layout, paletteOpen } from "../state/store";
import { usageInfo } from "../state/usage";
import { Palette } from "./Palette";
import { must } from "../testSupport";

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
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => ACTIONS, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), invoke: (r: { action: string; input?: unknown }) => invoke(r), usage: async () => ({ enabled: true, proactive: true, windowDays: 30, apps: [] }), usageRecord: async () => ({ recorded: true }), iconUrl: () => "" } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
let root: HTMLElement;
let style: HTMLStyleElement;
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'), "field");
const option = (text: string) => must([...root.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.includes(text)), text);
const peek = () => root.querySelector<HTMLElement>(".pal-peek");
const reads = (id = "notes.get.v1") => invoke.mock.calls.filter((c) => c[0].action === id).map((c) => c[0].input);
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const hover = (text: string) => act(() => { option(text).dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
async function open(query = "roadmap") {
  act(() => render(h(Palette, {}), root));
  await flush();
  const el = field();
  el.value = query;
  await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush(240);
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  ACTIONS = ALL;
  noteAnswer = async (id) => ({ note: { id, text: id === "n1" ? NOTE : "# Second roadmap\nother words" } });
  apps.value = [app("dev.mini.notes", "Notes"), app("dev.mini.files", "Files")]; layout.value = { mode: 1, items: [] }; usageInfo.value = null; protection.value = null;
  style = document.createElement("style"); document.head.appendChild(style);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); style.remove(); paletteOpen.value = false; apps.value = []; usageInfo.value = null; protection.value = null; vi.unstubAllGlobals(); vi.clearAllMocks(); });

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
    expect(root.querySelector(".pal-detail")?.textContent).toContain("Opens this note in Notes.");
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
    expect(root.querySelector(".pal-detail")?.textContent).toContain("Opens this note in Notes.");
    act(() => render(null, root));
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
    act(() => render(null, root));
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
    const side = must(root.querySelector<HTMLElement>(".pal-detail"), "side");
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
