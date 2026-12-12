// @vitest-environment happy-dom
// Kin, round eighty-three: the person renamed a file or folder in Files and the shell said `kin.moved` (src/kinMoves.ts). The
// view moves the makers (`madeKey`) and the Copy links kept with the places to the new path, so a pinned file at the new path
// still reads "Made by" its chat and a copy still reads "Copied from" its original. Nothing moves for another workspace or a
// path that holds no record.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/App";
import { kinMoves } from "../src/kinMoves";
import { madeKey, placesKey, readMade, readPlaces } from "../src/place";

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
const sidebar = vi.hoisted(() => ({ set: vi.fn(async (_entries: unknown[]) => 0) }));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  settings: {}, fs: mocks, kv: kvHost, intents: { send: mocks.send }, context: { workspace: "ws-a" }, view: {}, handle: () => () => {},
  ui: { setTitle: () => {}, toast: () => {} },
  sidebar: { set: sidebar.set, on: () => () => {} },
  on: (event: string, cb: (data: unknown) => void) => { listeners.set(event, cb); return () => { listeners.delete(event); }; },
} }));

const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

const AGENT = "dev.mini.agent";
let root: HTMLDivElement;
let disk: Record<string, string>;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const madeIn = (ws = "ws-a") => readMade(kvHost.data.get(`${ws}|${madeKey(ws)}`)).map((m) => [m.path, m.id]);
const forksIn = (ws = "ws-a") => (readPlaces(kvHost.data.get(`${ws}|${placesKey(ws)}`)).forks ?? []).map((f) => [f.path, f.from]);
const rows = () => (sidebar.set.mock.calls.at(-1)?.[0] ?? []) as { id: string; from?: unknown }[];
const mount = async () => { await act(async () => { render(<App />, root); }); await flush(); };
const say = async (move: { workspace: string; from: string; to: string }) => { await act(async () => { kinMoves.push(move); }); await flush(); };

beforeEach(() => {
  localStorage.clear(); listeners.clear(); vi.clearAllMocks(); kvHost.data.clear(); kinMoves.reset();
  disk = { "roadmap.md": "# Roadmap\n", "copy.md": "# Roadmap\n", "util.ts": "export {};\n" };
  mocks.send.mockResolvedValue({ ok: true });
  mocks.list.mockImplementation(async () => Object.keys(disk).filter((p) => !p.includes("/")).map((name) => ({ name, kind: "file" })));
  mocks.stat.mockImplementation(async (p: string) => {
    const rel = p.replace(/^\$\{workspace\}\/?/, "");
    const f = disk[rel];
    if (f === undefined) throw Object.assign(new Error("not found"), { code: "not_found" });
    return { kind: "file", size: f.length, mtime: 1 };
  });
  mocks.read.mockImplementation(async (p: string) => disk[p.replace(/^\$\{workspace\}\/?/, "")] ?? "");
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); kinMoves.reset(); });

it("a renamed file keeps its maker and its Copy link, and both pinned rows say so again", async () => {
  // plan.md was made by an Agent chat and copied to copy.md; the person renamed it to roadmap.md in Files.
  kvHost.data.set(`ws-a|${madeKey("ws-a")}`, { v: 1, made: [{ path: "plan.md", appId: AGENT, id: "c1", at: 1 }, { path: "util.ts", appId: AGENT, id: "c2", at: 1 }] });
  kvHost.data.set(`ws-a|${placesKey("ws-a")}`, { v: 1, pins: [{ path: "roadmap.md", at: 1 }, { path: "copy.md", at: 2 }], forks: [{ path: "copy.md", from: "plan.md", at: 1 }] });
  await mount();
  await vi.waitFor(() => expect(sidebar.set).toHaveBeenCalled());
  expect(rows().find((r) => r.id === "roadmap.md")).not.toHaveProperty("from");
  await say({ workspace: "ws-a", from: "plan.md", to: "roadmap.md" });
  expect(madeIn()).toEqual([["roadmap.md", "c1"], ["util.ts", "c2"]]);
  expect(forksIn()).toEqual([["copy.md", "roadmap.md"]]);
  await vi.waitFor(() => expect(rows().find((r) => r.id === "roadmap.md")?.from).toEqual([{ rel: "made", id: "c1", appId: AGENT }]));
  expect(rows().find((r) => r.id === "copy.md")?.from).toEqual([{ rel: "forked", id: "roadmap.md" }]);
});

it("a renamed folder moves every record under it, and a move said before the view was up is taken once it is", async () => {
  kvHost.data.set(`ws-a|${madeKey("ws-a")}`, { v: 1, made: [{ path: "notes/a.md", appId: AGENT, id: "c1", at: 1 }, { path: "notes/sub/b.md", appId: AGENT, id: "c2", at: 1 }, { path: "notes-old/c.md", appId: AGENT, id: "c3", at: 1 }] });
  kvHost.data.set(`ws-a|${placesKey("ws-a")}`, { v: 1, pins: [], forks: [{ path: "notes/a copy.md", from: "notes/a.md", at: 1 }, { path: "x.md", from: "y.md", at: 1 }] });
  kinMoves.push({ workspace: "ws-a", from: "notes", to: "docs" });
  await mount();
  await vi.waitFor(() => expect(madeIn()).toEqual([["docs/a.md", "c1"], ["docs/sub/b.md", "c2"], ["notes-old/c.md", "c3"]]));
  expect(forksIn()).toEqual([["docs/a copy.md", "docs/a.md"], ["x.md", "y.md"]]);
  expect(kinMoves.take()).toEqual([]);
});

it("a path that holds no record, or a move in another workspace, changes nothing", async () => {
  const made = { v: 1, made: [{ path: "util.ts", appId: AGENT, id: "c2", at: 1 }] };
  const places = { v: 1, pins: [{ path: "util.ts", at: 1 }], forks: [{ path: "copy.md", from: "util.ts", at: 1 }] };
  kvHost.data.set(`ws-a|${madeKey("ws-a")}`, made);
  kvHost.data.set(`ws-a|${placesKey("ws-a")}`, places);
  await mount();
  kvHost.set.mockClear(); kvHost.delete.mockClear(); sidebar.set.mockClear();
  await say({ workspace: "ws-a", from: "plan.md", to: "roadmap.md" });
  await say({ workspace: "ws-b", from: "util.ts", to: "lib.ts" });
  expect(kvHost.set).not.toHaveBeenCalled();
  expect(kvHost.delete).not.toHaveBeenCalled();
  expect(sidebar.set).not.toHaveBeenCalled();
  expect(kvHost.data.get(`ws-a|${madeKey("ws-a")}`)).toEqual(made);
  expect(kvHost.data.get(`ws-a|${placesKey("ws-a")}`)).toEqual(places);
});

it("round ninety: a renamed pinned file stays pinned at its new path, with its maker, and the old row goes", async () => {
  kvHost.data.set(`ws-a|${madeKey("ws-a")}`, { v: 1, made: [{ path: "plan.md", appId: AGENT, id: "c1", at: 1 }] });
  kvHost.data.set(`ws-a|${placesKey("ws-a")}`, { v: 1, pins: [{ path: "plan.md", at: 1 }, { path: "util.ts", at: 2 }] });
  disk["plan.md"] = "# Plan\n";
  await mount();
  await vi.waitFor(() => expect(rows().map((r) => r.id)).toEqual(expect.arrayContaining(["plan.md", "util.ts"])));
  delete disk["plan.md"]; disk["roadmap.md"] = "# Plan\n";
  await say({ workspace: "ws-a", from: "plan.md", to: "roadmap.md" });
  expect(readPlaces(kvHost.data.get(`ws-a|${placesKey("ws-a")}`)).pins.map((p) => p.path)).toEqual(["roadmap.md", "util.ts"]);
  await vi.waitFor(() => expect(rows().find((r) => r.id === "roadmap.md")?.from).toEqual([{ rel: "made", id: "c1", appId: AGENT }]));
  expect(rows().map((r) => r.id)).not.toContain("plan.md");
});
