// @vitest-environment happy-dom
// "Kept about this" in a team workspace or project: the team room's notes are sorted into the same sections, under the
// team's name, read from the room the Notes view lists there (opened with no presence). Notes' own lookup is a stand-in.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const README = "https://github.com/mini/mini/blob/main/README.md";
const note = (id: string, text: string, o: Record<string, unknown> = {}) => ({ id, text, pinned: false, createdAt: 1, updatedAt: 2, ...o });
const sources = vi.hoisted(() => ({
  lookupAbout: vi.fn(async (_s: unknown, onKept?: (groups: unknown[], settled: boolean) => void) => { onKept?.([], true); return [] as unknown[]; }),
  createJot: vi.fn(async () => ({})),
}));
const sdk = vi.hoisted(() => ({
  scope: { kind: "workspace", key: "ws:t", label: { workspace: "Design team" }, role: "member", capabilities: { canWrite: true, canArrange: true } } as Record<string, unknown>,
  entries: [] as { id: string; value: unknown }[],
  opened: [] as Record<string, unknown>[],
  change: null as null | (() => void),
  closed: 0,
  listeners: new Map<string, (a: unknown) => void>(),
  ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
}));
vi.mock("../src/about/sources", () => sources);
vi.mock("../src/api", () => ({ api: {}, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "acct/ws_t" }, settings: {}, view: { id: "about", slot: "sidebar-panel", params: { url: "https://github.com/mini/mini/blob/main/README.md", title: "Mini README" } },
    on: (name: string, cb: (a: unknown) => void) => { sdk.listeners.set(name, cb); return () => {}; },
    ui: sdk.ui,
    collab: {
      scope: () => sdk.scope,
      room: async (name: string, opts: Record<string, unknown>) => {
        sdk.opened.push({ name, ...opts });
        return {
          scope: sdk.scope, readOnly: false,
          entries: () => sdk.entries,
          subscribe: (type: string, cb: () => void) => { if (type === "change") sdk.change = cb; return () => { sdk.change = null; }; },
          close: () => { sdk.closed++; },
        };
      },
    },
  },
}));
import { AboutPanel } from "../src/about/AboutPanel";

const host = document.createElement("div");
document.body.append(host);
beforeEach(() => {
  vi.clearAllMocks(); sdk.listeners.clear(); sdk.opened = []; sdk.closed = 0;
  sdk.scope = { ...sdk.scope, kind: "workspace" };
  sdk.entries = [
    { id: "t_1", value: note("t_1", `Team clip\n${README}`, { kind: "clip", updatedAt: 5 }) },
    { id: "t_2", value: note("t_2", "Our plan cites https://github.com/mini/mini/blob/main/README.md today", { updatedAt: 4 }) },
    { id: "t_3", value: note("t_3", "Lunch") },
  ];
});
afterEach(() => { render(null, host); });
const tick = async (n = 8) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<AboutPanel />, host); }); await tick(); };
const text = (sel: string) => [...host.querySelectorAll(sel)].map((el) => el.textContent?.replace(/\s+/g, " ").trim());

describe("the panel in a team workspace", () => {
  it("lists the team room's notes about the page under the team's name, from a room opened with no presence", async () => {
    await mount();
    expect(sdk.opened).toEqual([expect.objectContaining({ name: "notes", presenceMs: 0 })]);
    expect(text(".about-team .about-app-head")).toEqual(["In Design team"]);
    expect(text(".about-team h4")).toEqual(["Clips from this page 1", "Notes that cite it 1"]);
    expect(text(".about-team .item .title")).toEqual(["Team clip", "Our plan cites https://github.com/mini/mini/blob/main/README.md today"]);
    expect(host.querySelector(".mini-empty")).toBeNull();
    // A team note opens in the Notes view, which lists the room there.
    await act(async () => { host.querySelector<HTMLElement>(".about-team .item")?.click(); });
    expect(sdk.ui.openView).toHaveBeenCalledWith({ view: "main", params: { noteId: "t_1" } });
  });

  it("follows the room as it changes, and closes it when the panel goes", async () => {
    await mount();
    sdk.entries = [...sdk.entries, { id: "t_4", value: note("t_4", `Another clip\n${README}`, { kind: "clip", updatedAt: 9 }) }];
    await act(async () => { sdk.change?.(); });
    await tick();
    expect(text(".about-team h4")[0]).toBe("Clips from this page 2");
    render(null, host);
    expect(sdk.closed).toBe(1);
  });

  it("in a personal workspace no room is opened and nothing new is drawn", async () => {
    sdk.scope = { ...sdk.scope, kind: "personal" };
    await mount();
    expect(sdk.opened).toEqual([]);
    expect(host.querySelector(".about-team")).toBeNull();
  });
});
