// @vitest-environment happy-dom
// Bookmarks as a person meets them: B or the More menu keeps the page, Contents lists it, × lets it go with a way back.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { ReaderSession } from "../src/session";

const h = vi.hoisted(() => ({
  sessions: [] as ReaderSession[], kv: new Map<string, unknown>(), down: false,
  commands: new Set<(c: { name: string; args?: unknown }) => void>(), toasts: [] as [string, string | undefined][],
}));
vi.mock("@mini/sdk", () => ({ mini: {
  theme: "light", view: { params: {}, slot: "full-page" }, context: { workspace: "ws", account: "ana" },
  on: (name: string, cb: (c: { name: string; args?: unknown }) => void) => { if (name !== "command") return () => {}; h.commands.add(cb); return () => { h.commands.delete(cb); }; },
  handle: () => () => {},
  ui: { setTitle: () => {}, toast: (text: string, action?: string) => { h.toasts.push([text, action]); } },
  intents: { initial: () => null, send: async () => ({ ok: true }) },
  typed: () => ({ call: () => new Promise(() => {}) }),
  kv: {
    get: async (k: string) => structuredClone(h.kv.get(k)),
    set: async () => {},
    compareExchange: async (k: string, _was: unknown, next: unknown) => { if (h.down) throw new Error("The disk is full."); h.kv.set(k, structuredClone(next)); return true; },
  },
} }));
vi.mock("../src/session", async (load) => {
  const m = await load<typeof import("../src/session")>();
  class Reading extends m.ReaderSession {
    constructor() {
      super();
      this.state = { ...this.state, status: "ready", name: "book.pdf", title: "Book", pages: 30, page: 12, generation: 1 };
      this.doc = {} as never;
      h.sessions.push(this);
    }
    fileId() { return Promise.resolve("a".repeat(32)); }
  }
  return { ...m, ReaderSession: Reading };
});
vi.mock("../src/api", async (load) => {
  const m = await load<typeof import("../src/api")>();
  return { ...m, api: { ...m.api, prefs: () => new Promise(() => {}), library: () => new Promise(() => {}), savePrefs: async () => ({}), saveProgress: async () => ({}) } };
});
vi.mock("../src/view/PageScroller", () => ({ PageScroller: () => <div class="pages" /> }));
import { App } from "../src/App";

const host = document.createElement("div");
document.body.append(host);
const session = () => { const s = h.sessions[0]; if (!s) throw new Error("No session"); return s; };
const key = (k: string) => act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 5)); });
const press = (find: () => Element | null | undefined) => act(async () => { const b = find(); if (!(b instanceof HTMLElement)) throw new Error("No button"); b.click(); await new Promise((r) => setTimeout(r, 5)); });
const item = (words: string) => [...host.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent === words);
const rows = () => [...host.querySelectorAll(".bookmarks .bm-go")].map((b) => b.textContent);

beforeEach(async () => {
  h.kv.clear(); h.toasts.length = 0; h.down = false;
  await act(async () => { render(<App />, host); await new Promise((r) => setTimeout(r, 5)); });
  await act(async () => { session().goto(12); });
});
afterEach(async () => { await act(async () => { render(null, host); }); });

it("keeps the page on B, lists it over the Contents and says so in the corner", async () => {
  await key("s");
  expect(host.querySelector(".bookmarks")).toBeNull();
  await key("b");
  expect(rows()).toEqual(["Page 1212"]);
  expect(host.querySelector(".readleft")?.textContent).toContain("Bookmarked");
  expect(h.toasts.at(-1)?.[0]).toContain("Contents");
  await act(async () => { session().goto(3); });
  expect(host.querySelector(".readleft")?.textContent).not.toContain("Bookmarked");
  await press(() => host.querySelector(".bm-go"));
  expect(session().state.page).toBe(12);
});

it("lets one go from the list, with a way to put it back", async () => {
  await key("s");
  await key("b");
  await press(() => host.querySelector('button[aria-label="Remove the bookmark on page 12"]'));
  expect(rows()).toEqual([]);
  expect(document.activeElement?.getAttribute("role")).toBe("tab");
  expect(h.toasts.at(-1)).toEqual(["Removed the bookmark on page 12", "Put back"]);
  // Another message's Undo is not this one's.
  await act(async () => { for (const c of h.commands) c({ name: "toast.action", args: { action: "Undo" } }); await new Promise((r) => setTimeout(r, 5)); });
  expect(rows()).toEqual([]);
  await act(async () => { for (const c of h.commands) c({ name: "toast.action", args: { action: "Put back" } }); await new Promise((r) => setTimeout(r, 5)); });
  expect(rows()).toEqual(["Page 1212"]);
});

it("is in the More menu, which says what a press does", async () => {
  await press(() => host.querySelector('button[aria-label="More"]'));
  await press(() => item("Bookmark this page"));
  await press(() => host.querySelector('button[aria-label="More"]'));
  expect(item("Remove bookmark")).toBeTruthy();
});

it("says what went wrong and shows no bookmark when it could not be kept", async () => {
  h.down = true;
  await key("b");
  expect(host.textContent).toContain("Could not keep the bookmark. The disk is full.");
  expect(host.querySelector(".readleft")?.textContent).not.toContain("Bookmarked");
});
