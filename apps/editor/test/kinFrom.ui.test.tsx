// @vitest-environment happy-dom
// Kin in the Editor: a file opened from another app's row (an Agent chat's "Open in Editor"), with the hand-off's sender
// stamped by the shell, carries `opened` from that row once it is pinned (only a pinned file is a sidebar row). A source
// the shell did not stamp is not a link. Session only: the remembered links go with the workspace. A file an Agent run
// created (`editor.write.v1`, kept by the worker under `madeKey`) carries `made` from the run's chat once it is pinned.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/App";
import { checkEntryKin, stampKinSource } from "@mini/types";
import { madeKey, placesKey } from "../src/place";

const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn(), send: vi.fn() }));
const listeners = vi.hoisted(() => new Map<string, (data: unknown) => void>());
const kvHost = vi.hoisted(() => {
  const data = new Map<string, unknown>();
  return {
    data,
    get: vi.fn(async (k: string, ws?: string) => data.get(`${ws}|${k}`)),
    set: vi.fn(async (k: string, v: unknown, ws?: string) => { data.set(`${ws}|${k}`, structuredClone(v)); }),
    delete: vi.fn(async (k: string, ws?: string) => { data.delete(`${ws}|${k}`); }),
  };
});
/** `set` hears the pinned rows alone, which is what this file is about; `all` keeps the last whole list (openRows.ts adds the open files). */
const sidebar = vi.hoisted(() => ({
  all: [] as { id: string; state?: { active?: boolean }; actions: { id: string }[] }[],
  handlers: new Map<string, (args: { id: string; action?: string }) => unknown>(),
  set: vi.fn(async (_entries: unknown[]) => 0),
}));
const toasts = vi.hoisted(() => [] as string[]);
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  settings: {}, fs: mocks, kv: kvHost, intents: { send: mocks.send }, context: { workspace: "ws-a" }, view: {}, handle: () => () => {},
  ui: { setTitle: () => {}, toast: (t: string) => { toasts.push(t); } },
  sidebar: { set: async (rows: typeof sidebar.all) => {
    const had = sidebar.all.some((r) => r.actions.some((a) => a.id === "unpin"));
    sidebar.all = rows;
    const pinned = rows.filter((r) => r.actions.some((a) => a.id === "unpin")).map(({ state: _s, ...r }) => ({ ...r, actions: r.actions.filter((a) => a.id !== "closeFile") }));
    return pinned.length || had ? sidebar.set(pinned) : 0;
  }, on: (cmd: string, fn: (args: { id: string }) => unknown) => { sidebar.handlers.set(cmd, fn); return () => { sidebar.handlers.delete(cmd); }; } },
  on: (event: string, cb: (data: unknown) => void) => { listeners.set(event, cb); return () => { listeners.delete(event); }; },
} }));

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

const CODE = "// util\nexport function total(items) {\n  let sum = 0;\n  for (const n of items) sum += n;\n  return sum;\n}\n";
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
let root: HTMLDivElement;
let disk: Record<string, string>;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const click = async (selector: string) => { const el = root.querySelector<HTMLElement>(selector); expect(el).toBeTruthy(); await act(async () => { el?.click(); }); await flush(); };
/** The Pin row in the path bar's More menu: "Pin this file", or "Unpin this file" with a check once pinned. */
const pinRow = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => /^(Pin|Unpin) this file$/.test(b.querySelector(".t")?.textContent ?? "")) ?? null;
/** Pin or unpin the open file from the path bar's More menu. */
const pinViaMore = async () => { await click('button[aria-label="More"]'); const row = pinRow(); expect(row).toBeTruthy(); await act(async () => { row?.click(); }); await flush(); };
const lastRows = () => must(sidebar.set.mock.calls.at(-1))[0] as { id: string; subtitle?: string; actions: { id: string }[] }[];

beforeEach(async () => {
  localStorage.clear(); listeners.clear(); sidebar.handlers.clear(); sidebar.all = []; vi.clearAllMocks(); kvHost.data.clear(); toasts.length = 0;
  disk = { "util.ts": CODE, "b.txt": "b\n", "notes.md": "# Notes\n\nSee [the queue paper](https://queues.example/paper).\n" };
  mocks.send.mockResolvedValue({ ok: true });
  mocks.list.mockImplementation(async () => Object.keys(disk).map((name) => ({ name, kind: "file" })));
  mocks.stat.mockImplementation(async (p: string) => {
    const f = disk[p.split("/").pop() ?? ""];
    if (f === undefined) throw Object.assign(new Error("not found"), { code: "not_found" });
    return { kind: "file", size: f.length, mtime: 1 };
  });
  mocks.read.mockImplementation(async (p: string) => disk[p.split("/").pop() ?? ""] ?? "");
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); }); await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

const params = async (p: unknown) => { await act(async () => { must(listeners.get("command"))({ name: "view.params", args: { params: p } }); }); await flush(); };
const AGENT = "dev.mini.agent";

it("a pinned file opened from an Agent chat carries opened from the chat, and the host's check keeps it", async () => {
  // What the Agent sends (`openInEditor(..., kinFrom)`), as the shell's frame passes it on.
  await params(stampKinSource({ path: "util.ts", line: 2, kinFrom: "c1" }, AGENT));
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy());
  expect(sidebar.set).not.toHaveBeenCalled(); // not pinned: no row, so nothing new shows
  await pinViaMore();
  const row = lastRows()[0] as { id: string; from?: unknown };
  expect(row).toMatchObject({ id: "util.ts", from: [{ rel: "opened", id: "c1", appId: AGENT }] });
  expect(checkEntryKin(row)).toEqual({ ok: true, from: [{ rel: "opened", id: "c1", appId: AGENT }] });
});

it("an already pinned file republishes with the new source, newest first, a repeat moved up", async () => {
  await click('.trow[title="util.ts"]');
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy());
  await pinViaMore();
  expect((lastRows()[0] as { from?: unknown }).from).toBeUndefined();
  await params(stampKinSource({ path: "util.ts", kinFrom: "c1" }, AGENT));
  await vi.waitFor(() => expect((lastRows()[0] as { from?: unknown }).from).toEqual([{ rel: "opened", id: "c1", appId: AGENT }]));
  await params(stampKinSource({ path: "util.ts", kinFrom: "c2" }, AGENT));
  await params(stampKinSource({ path: "util.ts", kinFrom: "c1" }, AGENT));
  await vi.waitFor(() => expect((lastRows()[0] as { from?: unknown }).from).toEqual([
    { rel: "opened", id: "c1", appId: AGENT }, { rel: "opened", id: "c2", appId: AGENT },
  ]));
});

it("a bare id the shell did not stamp is not a link, and the shell names the app that really called", async () => {
  await params({ path: "util.ts", kinFrom: "c1" }); // whose row it names is unknown
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy());
  await pinViaMore();
  expect((lastRows()[0] as { from?: unknown }).from).toBeUndefined();
  // An app that claims another app's row is rewritten to its own id by the shell's frame.
  expect(stampKinSource({ path: "util.ts", kinFrom: { id: "c1", appId: AGENT } }, "dev.mini.notes")).toEqual({ path: "util.ts", kinFrom: { id: "c1", appId: "dev.mini.notes" } });
});

it("a workspace change forgets where files were opened from", async () => {
  await params(stampKinSource({ path: "util.ts", kinFrom: "c1" }, AGENT));
  await act(async () => { must(listeners.get("context"))({ workspace: "ws-a" }); }); await flush();
  await click('.trow[title="util.ts"]');
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy());
  await pinViaMore();
  expect((lastRows()[0] as { from?: unknown }).from).toBeUndefined();
});

// The other way: a link followed in the Preview of a pinned file names the file's row, so the Browser's tab reads
// "Opened from" it. An unpinned file has no row and names nothing.
it("a link in a pinned file's Preview names its row in open.url", async () => {
  const modeTab = (label: string) => [...root.querySelectorAll<HTMLElement>('[aria-label="View"] [role="tab"]')].find((b) => b.textContent === label);
  await click('.trow[title="notes.md"]');
  await vi.waitFor(() => expect(modeTab("Preview")).toBeTruthy());
  await act(async () => { must(modeTab("Preview")).click(); }); await flush();
  await vi.waitFor(() => expect(root.querySelector(".md a")).toBeTruthy());
  await click(".md a");
  expect(mocks.send).toHaveBeenLastCalledWith({ intent: "open.url", data: { url: "https://queues.example/paper" } });
  await pinViaMore();
  expect(must(lastRows()[0]).id).toBe("notes.md");
  await vi.waitFor(() => expect(root.querySelector(".md a")).toBeTruthy());
  await click(".md a");
  expect(mocks.send).toHaveBeenLastCalledWith({ intent: "open.url", data: { url: "https://queues.example/paper", kinFrom: "notes.md" } });
});

// Kin `made`: the worker keeps the chat whose run created a file (made.test.ts); the view publishes it on the pinned file's row.
const remount = async () => {
  act(() => render(null, root)); vi.clearAllMocks();
  await act(async () => { render(<App />, root); }); await flush();
};
const MADE = { v: 1, made: [{ path: "util.ts", appId: AGENT, id: "c1", at: 1 }] };

it("a file an Agent run created carries made from the run's chat only once it is pinned, and the host's check keeps it", async () => {
  kvHost.data.set(`ws-a|${madeKey("ws-a")}`, MADE);
  await remount();
  await click('.trow[title="util.ts"]');
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy());
  expect(sidebar.set).not.toHaveBeenCalled(); // not pinned: no row
  await pinViaMore();
  const row = must(lastRows()[0]) as { id: string; from?: unknown };
  expect(row).toMatchObject({ id: "util.ts", from: [{ rel: "made", id: "c1", appId: AGENT }] });
  expect(checkEntryKin(row)).toEqual({ ok: true, from: [{ rel: "made", id: "c1", appId: AGENT }] });
  // An opener comes after the maker on the same row.
  await params(stampKinSource({ path: "util.ts", kinFrom: "c2" }, AGENT));
  await vi.waitFor(() => expect((lastRows()[0] as { from?: unknown }).from).toEqual([{ rel: "made", id: "c1", appId: AGENT }, { rel: "opened", id: "c2", appId: AGENT }]));
  // Another pinned file names no maker.
  await click('.trow[title="b.txt"]');
  await pinViaMore();
  expect(lastRows().find((r) => r.id === "b.txt")).not.toHaveProperty("from");
});

it("a pinned file that is gone drops its maker, so a file made at its path later does not name that chat", async () => {
  kvHost.data.set(`ws-a|${placesKey("ws-a")}`, { v: 1, pins: [{ path: "util.ts", at: 1 }] });
  kvHost.data.set(`ws-a|${madeKey("ws-a")}`, MADE);
  delete disk["util.ts"];
  await remount();
  await vi.waitFor(() => expect(sidebar.set).toHaveBeenCalled());
  expect(must(lastRows()[0])).toMatchObject({ id: "util.ts", subtitle: expect.stringContaining("Not in the folder") });
  expect(lastRows()[0]).not.toHaveProperty("from");
  await vi.waitFor(() => expect(kvHost.data.has(`ws-a|${madeKey("ws-a")}`)).toBe(false));
  disk["util.ts"] = CODE; // the person makes a file there again
  await remount();
  await vi.waitFor(() => expect(sidebar.set).toHaveBeenCalled());
  expect(must(lastRows()[0]).subtitle).not.toContain("Not in the folder");
  expect(lastRows()[0]).not.toHaveProperty("from");
});
