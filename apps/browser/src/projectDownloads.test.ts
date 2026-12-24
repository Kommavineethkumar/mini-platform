// A project's downloads go in its folder (Labs: Projects), the Browser's half: which files it offers, what it asks of Mini's window, and
// that the Downloads list says where each file is afterwards.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseProjectHere, setProjectHere } from "@mini/kit";
import { parseDownloadsTold } from "@mini/types/projectDownloads";
import type { Download } from "./core/downloads";

const store = new Map<string, unknown>();
const heard = vi.hoisted(() => new Set<(c: unknown) => void>());
const h = vi.hoisted(() => ({ broken: false }));
vi.mock("./mini", () => ({
  standalone: false, isVisible: () => true, viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}), ready: async () => ({}),
  mini: {
    context: { workspace: "local:w1" }, app: { id: "dev.mini.browser" }, call: vi.fn(), handle: () => {}, cap: vi.fn(async () => ({})),
    on: (ev: string, fn: (c: unknown) => void) => { if (ev === "command") heard.add(fn); return () => heard.delete(fn); },
    kv: { get: async (k: string) => { if (h.broken) throw new Error("no storage"); return structuredClone(store.get(k)); }, set: async (k: string, v: unknown) => { store.set(k, structuredClone(v)); }, delete: async (k: string) => { store.delete(k); }, list: async () => [] },
    ui: { toast: vi.fn(), toastError: vi.fn() },
  },
}));
const live = await import("./live");
const P = await import("./projectDownloads");
const { projectTabIds } = await import("./projectTabs");
const { grants } = await import("./access");
const { KV } = await import("./core/types");
const { applyDownload, storable } = await import("./core/downloads");

const sent: { project: string; ids: string[]; auto?: true }[] = [];
const parent = { postMessage: (m: { type: string }) => { if (m.type === "project.downloads") { const { mini: _m, type: _t, ...ask } = m as never as { mini: 1; type: string; project: string; ids: string[] }; sent.push(ask); } } };
const settle = () => new Promise((r) => setTimeout(r, 5));
const here = (o: { name?: string; key?: string; takes?: string } | null) => setProjectHere(o && parseProjectHere({ key: "pj_a", name: "Lisbon", color: "#0a84ff", ids: ["t1"], takes: "ask", ...o }));
const row = (over: Partial<Download> = {}): Download => ({ id: "d_1", name: "map.pdf", url: "https://a.example/map.pdf", path: "/home/v/Downloads/map.pdf", state: "completed", startedAt: 1, mine: true, ...over });
const answer = (done: string[], rows: unknown[]) => { for (const fn of [...heard]) fn({ name: "labs.project.downloads", args: { done, rows } }); };
const FILED = { id: "d_1", path: "/w/Lisbon/map.pdf", name: "map.pdf", filed: "pj_a" };
const said = () => live.toasts.value.map((t) => t.text);
let stop: () => void;

beforeEach(() => {
  vi.stubGlobal("parent", parent);
  store.clear(); sent.length = 0; h.broken = false; live.downloads.value = [row()]; live.toasts.value = []; projectTabIds.value = new Set(["t1"]); grants.value = {};
  stop = P.startProjectDownloads();
});
afterEach(() => { stop(); here(null); live.downloads.value = []; projectTabIds.value = null; vi.unstubAllGlobals(); });

/** The events of one download in a tab of the project: it starts, and it is there. */
const runs = (d = row(), inProject: string | undefined = "pj_a") => { P.downloadForProject({ ...d, state: "started" }, inProject); return P.downloadForProject(d, inProject); };

describe("which files", () => {
  it("are the person's own finished ones with a name that says what they are", () => {
    expect(P.canMove(row())).toBe(true);
    for (const no of [{ mine: undefined }, { private: true }, { blocked: true }, { state: "started" as const }, { state: "failed" as const }, { path: undefined }, { filed: "pj_b" }, { nameCleaned: true }, { name: "invoice.pdf.exe" }]) expect(P.canMove(row(no)), JSON.stringify(no)).toBe(false);
  });
  it("are the person's only in a plain tab of theirs, with the lab on and no agent let into their tabs", () => {
    const tab = { private: false, agent: false };
    expect(P.isPersonsDownload(tab)).toBe(true);
    for (const no of [{ private: true }, { agent: true }, { peek: true as const }]) expect(P.isPersonsDownload({ ...tab, ...no })).toBe(false);
    grants.value = { run: Date.now() };
    expect(P.isPersonsDownload(tab)).toBe(false);
    grants.value = {}; projectTabIds.value = null;
    expect(P.isPersonsDownload(tab)).toBe(false);
  });
  it("are marked when they start, never later, and never when private", () => {
    const start = { downloadId: "g", state: "started", url: "https://a.example/f", path: "/d/f" }, ctx = { now: 1, id: () => "d" };
    const list = applyDownload([], start, { ...ctx, mine: true });
    expect(applyDownload(list, { ...start, state: "completed" }, ctx)[0]).toMatchObject({ mine: true });
    expect(storable(list)[0]).toMatchObject({ mine: true });
    expect(applyDownload(applyDownload([], start, ctx), { ...start, state: "completed" }, { ...ctx, mine: true })[0]).not.toHaveProperty("mine");
    expect(applyDownload([], start, { ...ctx, mine: true, private: true })[0]).not.toHaveProperty("mine");
  });
});

describe("the line that says a download is there", () => {
  it("offers to move it, asks by the row's id once the list is saved, and the row then says where it is", async () => {
    here({});
    const offer = runs();
    if (!offer || offer === "moving") throw new Error("no offer");
    expect(offer.label).toBe("Move to Lisbon");
    expect(sent).toEqual([]);
    offer.run();
    await settle();
    expect(sent).toEqual([{ project: "pj_a", ids: ["d_1"] }]);
    expect(store.get(KV.downloads)).toMatchObject([{ id: "d_1", path: "/home/v/Downloads/map.pdf", mine: true }]);
    expect(P.movingDownloads.value.has("d_1")).toBe(true);
    offer.run(); await settle();
    expect(sent).toHaveLength(1);
    answer(["d_1"], [FILED]); await settle();
    expect(P.movingDownloads.value.size).toBe(0);
    expect(live.downloads.value[0]).toMatchObject({ path: "/w/Lisbon/map.pdf", filed: "pj_a" });
    expect(store.get(KV.downloads)).toMatchObject([{ path: "/w/Lisbon/map.pdf", filed: "pj_a" }]);
    // Undo: it is in Downloads again and can be moved again.
    answer(["d_1"], [{ id: "d_1", path: "/home/v/Downloads/map 2.pdf", name: "map 2.pdf" }]); await settle();
    expect(live.downloads.value[0]).toMatchObject({ path: "/home/v/Downloads/map 2.pdf", name: "map 2.pdf" });
    expect(live.downloads.value[0]).not.toHaveProperty("filed");
  });
  it("offers nothing outside a project, in one that has no folder to use, or once the person is somewhere else", () => {
    expect(runs(row(), undefined)).toBeUndefined();
    here({ takes: "" });
    expect(runs()).toBeUndefined();
    here({});
    expect(runs(row({ private: true }))).toBeUndefined();
    P.downloadForProject(row({ state: "started" }), "pj_a");
    here({ key: "pj_b", name: "Work" });
    expect(P.downloadForProject(row(), "pj_b")).toBeUndefined();
  });
  it("moves it by itself when the project takes its downloads, after the person left it too, and says so when it stayed", async () => {
    here({ takes: "always" });
    P.downloadForProject(row({ state: "started" }), "pj_a");
    here(null);
    expect(P.downloadForProject(row(), undefined)).toBe("moving");
    await settle();
    expect(sent).toEqual([{ project: "pj_a", ids: ["d_1"], auto: true }]);
    answer(["d_1"], []); await settle();
    expect(said()).toEqual(["map.pdf downloaded"]);
  });
  it("only offers when the person turned that off while the file was on its way", () => {
    here({ takes: "always" });
    P.downloadForProject(row({ state: "started" }), "pj_a");
    here({});
    expect(P.downloadForProject(row(), "pj_a")).toMatchObject({ label: "Move to Lisbon" });
  });
});

it("asks nothing when the list can't be saved", async () => {
  h.broken = true;
  await P.moveToProject("pj_a", [row()]);
  expect(sent).toEqual([]);
  expect(said()).toEqual(["Browser couldn’t save the Downloads list, so nothing was moved."]);
  expect(P.movingDownloads.value.size).toBe(0);
});

it("Reader opens a file that is on its way where it lands", async () => {
  const from = P.whereItLands(row());
  void P.moveToProject("pj_a", [row()], true);
  await settle();
  answer(["d_1"], [FILED]);
  expect((await from).path).toBe("/w/Lisbon/map.pdf");
  expect((await P.whereItLands(row({ id: "gone" }))).id).toBe("gone");
});

it("reads the answer with care", () => {
  expect(parseDownloadsTold({ done: ["d_1"], rows: [FILED, { id: "d_1", path: "a\nb", name: "x" }, { id: 1 }, null] })).toEqual({ done: ["d_1"], rows: [FILED] });
  for (const bad of [null, {}, { done: "d_1", rows: [] }, { done: ["d_1"] }, { done: [1], rows: [] }]) expect(parseDownloadsTold(bad)).toBeNull();
});
