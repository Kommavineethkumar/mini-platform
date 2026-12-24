// @vitest-environment happy-dom
// A project's downloads go in its folder (labs.projects; docs/design/projects.md, "Its downloads"): who may ask, where the file goes, what the
// project and the Browser are told, and the way back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h as el, render } from "preact";
import { act } from "preact/test-utils";
import type { DownloadsAsk } from "@mini/types/projectDownloads";
import { api, type FiledDownloads } from "../api/client";
import { presenting } from "../state/audience";
import { type AppMessage, parseAppMessage } from "../state/bridgeMsg";
import { labProjects } from "../state/labSignals";
import { emptyProjects, type Project } from "../state/projects";
import { editProject, newProject, projects, projectsLocked, projectsState } from "../state/projectsStore";
import { sidebarEntries } from "../state/sidebar";
import { apps, contexts, toasts } from "../state/store";
import type { FrameCtx } from "./bridge";

const h = vi.hoisted(() => ({ frames: [] as unknown[], sent: [] as { to: unknown; name: string; args: { done: string[]; rows: unknown[] } }[], tap: undefined as undefined | ((ctx: unknown, msg: unknown) => void), keyboard: true }));
vi.mock("./bridge", async (o) => ({
  ...(await o<object>()), allFrames: () => h.frames, onFrameReady: vi.fn(),
  post: (to: unknown, m: { name: string; args: never }) => { h.sent.push({ to, name: m.name, args: m.args }); },
  tapFrameMessages: (fn: (ctx: unknown, msg: unknown) => void) => { h.tap = fn; return () => {}; },
}));
vi.mock("./runKeys", async (o) => ({ ...(await o<object>()), frameHasKeyboard: () => h.keyboard }));
const { stayedWords, wireProjectDownloads } = await import("./projectDownloads");
const { ProjectMenu } = await import("./sidebar/ProjectPanels");
const { takesDownloads } = await import("./projectFrames");

const frame = (appId: string, workspace = "local:w1") => ({ appId, ready: true, context: { workspace } }) as unknown as FrameCtx;
const BROWSER = frame("dev.mini.browser"), SECOND = frame("dev.mini.browser"), AWAY = frame("dev.mini.browser", "local:w2"), NOTES = frame("dev.mini.notes");
h.frames.push(BROWSER, SECOND, AWAY, NOTES);
const settle = () => new Promise((r) => setTimeout(r, 0));
let id = "";
const project = (): Project => { const p = projects.value.find((x) => x.id === id); if (!p) throw new Error("no project"); return p; };
const ask = async (more: Partial<DownloadsAsk> = {}, from = BROWSER) => { h.tap?.(from, { type: "project.downloads", project: id, ids: ["d_1"], ...more } as AppMessage); await settle(); };
const moved = (folder: string, name = "map.pdf"): FiledDownloads & { undo: string } => ({ moved: [{ id: "d_1", name, path: `/w/${folder}/${name}`, item: `${folder}/${name}` }], left: [], undo: "pd_1" });
const fileDownloads = vi.spyOn(api, "fileDownloads"), unfile = vi.spyOn(api, "unfileDownloads");
const last = () => toasts.value.at(-1);

beforeEach(() => {
  localStorage.clear();
  h.sent = []; h.keyboard = true; projectsLocked.value = false; projectsState.value = emptyProjects(); sidebarEntries.value = []; toasts.value = [];
  contexts.value = { active: { workspace: "local:w1" }, local: [{ id: "local:w1", name: "Personal", folder: "/w" }], accounts: [] } as never;
  apps.value = [{ id: "dev.mini.files", enabled: true, scope: { kind: "local" }, manifest: { id: "dev.mini.files", name: "Files", capabilities: [], views: [] } }] as never;
  wireProjectDownloads(); labProjects.value = true;
  id = newProject([{ appId: "dev.mini.browser", id: "t1", kind: "tab", title: "Tram", url: "https://a.test/" }], { name: "Lisbon: trip?" }) ?? "";
  fileDownloads.mockReset().mockImplementation(async ({ folder }) => moved(folder));
  unfile.mockReset().mockResolvedValue({ moved: [{ id: "d_1", name: "map.pdf", path: "/home/v/Downloads/map.pdf" }], left: [] });
});
afterEach(() => { labProjects.value = false; presenting.value = false; projectsState.value = emptyProjects(); contexts.value = null; toasts.value = []; });

describe("a press on Move", () => {
  it("puts the file in a folder with the project's name, points the project at it, and tells the Browser of that workspace alone", async () => {
    await ask();
    expect(fileDownloads).toHaveBeenCalledWith({ context: expect.objectContaining({ workspace: "local:w1" }), ids: ["d_1"], folder: "Lisbon trip" });
    expect(project().items.at(-1)).toMatchObject({ appId: "dev.mini.files", id: "open:Lisbon trip/map.pdf", kind: "item", title: "map.pdf" });
    expect(h.sent.map((s) => s.to)).toEqual([BROWSER, SECOND]);
    expect(h.sent[0]).toMatchObject({ name: "labs.project.downloads", args: { done: ["d_1"], rows: [{ id: "d_1", path: "/w/Lisbon trip/map.pdf", name: "map.pdf", filed: id }] } });
    expect(last()).toMatchObject({ text: "Moved map.pdf to Lisbon: trip?, in the folder Lisbon trip.", action: "Undo", second: { label: "Always do this" } });
    // The folder stays the project's when it gets another name.
    editProject(id, { name: "Porto" });
    await ask({ ids: ["d_2"] });
    expect(fileDownloads.mock.calls[1]?.[0].folder).toBe("Lisbon trip");
  });
  it("goes in the folder the project's work is in, when the workspace holds it", async () => {
    editProject(id, { env: { kind: "research", folder: "/w/Trips/Lisbon", vars: [], setup: [] } });
    await ask();
    expect(fileDownloads.mock.calls[0]?.[0].folder).toBe("Trips/Lisbon");
    expect(project().downloads).toBeUndefined();
    editProject(id, { env: { kind: "research", folder: "/elsewhere/Lisbon", vars: [], setup: [] } });
    await ask();
    expect(fileDownloads.mock.calls[1]?.[0].folder).toBe("Lisbon trip");
  });
  it("is undone whole: the file, the project's row, the folder it chose, and what the Browser keeps", async () => {
    const before = project();
    await ask();
    h.sent = [];
    last()?.onAction?.();
    await settle();
    expect(unfile).toHaveBeenCalledWith("pd_1");
    expect(project()).toEqual(before);
    expect(h.sent[0]?.args).toEqual({ done: ["d_1"], rows: [{ id: "d_1", path: "/home/v/Downloads/map.pdf", name: "map.pdf" }] });
  });
  it("keeps the project's row when the file was changed since", async () => {
    await ask();
    unfile.mockResolvedValue({ moved: [], left: [{ id: "d_1", reason: "changed" }] });
    last()?.onAction?.();
    await settle();
    expect(project().items).toHaveLength(2);
    expect(last()?.text).toBe("1 file was changed or moved since, so it stays in the project.");
  });
  it("says why nothing moved, and gives the button back", async () => {
    fileDownloads.mockResolvedValue({ moved: [], left: [{ id: "d_1", reason: "gone" }] });
    await ask();
    expect(last()?.text).toBe("Nothing was moved. It is not in your Downloads folder any more.");
    expect(project().items).toHaveLength(1);
    fileDownloads.mockRejectedValue(new Error("The project's folder can't be used."));
    await ask();
    expect(last()?.text).toBe("The project's folder can't be used.");
    expect(h.sent.at(-1)?.args).toEqual({ done: ["d_1"], rows: [] });
    expect(stayedWords([{ reason: "gone" }, { reason: "long" }])).toBe("2 files stayed in Downloads.");
  });
});

describe("who may ask", () => {
  it("is only the Browser, in the frame in use, in the workspace in front, with the lab on and nobody beside", async () => {
    const no = async (from = BROWSER) => { await ask({}, from); expect(fileDownloads).not.toHaveBeenCalled(); };
    await no(NOTES); await no(AWAY);
    h.keyboard = false; await no(); h.keyboard = true;
    presenting.value = true; await no(); presenting.value = false;
    projectsLocked.value = true; await no(); projectsLocked.value = false;
    await ask({ project: "pj_00000000" }); expect(fileDownloads).not.toHaveBeenCalled();
    labProjects.value = false; await no();
    expect(toasts.value).toEqual([]);
  });
  it("moves by itself only for a project that takes its downloads, which the person says on the line or in its menu", async () => {
    h.keyboard = false;
    await ask({ auto: true });
    expect(fileDownloads).not.toHaveBeenCalled();
    h.keyboard = true; await ask();
    expect(takesDownloads(project())).toBe("ask");
    last()?.second?.run();
    expect(takesDownloads(project())).toBe("always");
    h.keyboard = false; await ask({ auto: true });
    expect(fileDownloads).toHaveBeenCalledTimes(2);
    expect(last()).toMatchObject({ action: "Undo" });
    expect(last()?.second).toBeUndefined();
  });
  it("is turned on and off in the project's menu, which has the row only where it can work", () => {
    const root = document.body.appendChild(document.createElement("div"));
    const rows = () => { act(() => render(el(ProjectMenu, { at: { id, x: 0, y: 0 }, onClose: () => {} }), root)); return [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].filter((m) => m.textContent?.includes("downloads")); };
    expect(rows().map((r) => r.textContent)).toEqual(["Move downloads here, Each file you download in its pages"]);
    act(() => rows()[0]?.click());
    expect(project().downloads).toEqual({ always: true });
    expect(rows().map((r) => r.textContent)).toEqual(["Stop moving downloads here"]);
    act(() => rows()[0]?.click());
    expect(project().downloads).toBeUndefined();
    contexts.value = { active: { workspace: "local:w1" }, local: [{ id: "local:w1", name: "Personal" }], accounts: [] } as never;
    expect(rows()).toEqual([]);
    act(() => render(null, root)); root.remove();
  });
  it("cannot name a path or a folder", () => {
    const parse = (d: object) => parseAppMessage({ data: { mini: 1, type: "project.downloads", ...d }, source: window, origin: "null" }, window);
    expect(parse({ project: "pj_1", ids: ["d_1"], folder: "../out", path: "/etc/passwd" })).toEqual({ type: "project.downloads", project: "pj_1", ids: ["d_1"] });
    for (const bad of [{}, { project: "pj_1", ids: [] }, { project: "../x", ids: ["d"] }, { project: "pj_1", ids: ["a\nb"] }, { project: "pj_1", ids: [1] }, { project: "pj_1", ids: ["d"], auto: "yes" }, { project: "pj_1", ids: Array(31).fill("d") }]) expect(parse(bad)).toBeNull();
  });
});

it("a team's project gets the file on this device alone, and stays the person's side of it", async () => {
  contexts.value = { active: { account: "a", org: "o", workspace: "a/w" }, local: [], accounts: [{ id: "a", orgs: [{ id: "o", workspaces: [{ id: "a/w", folder: "/w", projects: [{ id: "p9", name: "Launch" }] }] }] }] } as never;
  const team = { ...BROWSER, context: { workspace: "a/w" } } as FrameCtx;
  await ask({ project: "team:p9" }, team);
  const p = projects.value.find((x) => x.team === "p9");
  expect(p?.items).toMatchObject([{ id: "open:Launch/map.pdf" }]);
  expect(p?.items[0]).not.toHaveProperty("shareId");
  expect(p?.downloads).toEqual({ folder: "Launch" });
});
