// @vitest-environment happy-dom
// Projects (labs.projects): a project goes on pointing at what the person renamed or moved in Files, with related tabs off, in every
// project of the Files frame's workspace and in no other. The real shell bridge and store; nothing mocked.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { labKin, labProjects } from "../state/labSignals";
import { addProject, emptyProjects, serializeProjects, type Project, type ProjectsState } from "../state/projects";
import { projectsKey, projectsLocked, projectsState } from "../state/projectsStore";
import { contexts } from "../state/store";
import { markReady, registerFrame } from "./bridge";
import { noteProjectBarMove, wireProjectMoves } from "./projectMoves";

const F = "dev.mini.files", E = "dev.mini.editor";
const project = (n: number, ids: string[]): Project => ({ id: `pj_0000000${n}`, name: `P${n}`, color: "blue", apps: [], openedAt: 0, createdAt: 0, items: ids.map((id) => ({ appId: F, id, kind: "item", title: "a.md", addedAt: 0 })) });
const state = (...list: Project[]): ProjectsState => list.reduce(addProject, emptyProjects());
const regs: { unregister(): void }[] = [];
function frame(appId: string, workspace: string) {
  const win = { postMessage: () => {} } as unknown as Window;
  const r = registerFrame({ itemId: `${appId}-${regs.length}`, appId, win, hostOrigin: "http://127.0.0.1:7410", handler: () => {}, context: { workspace } });
  regs.push(r);
  markReady(r.ctx);
  return (from: string, to: string) => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "files.moved", from, to }, source: win as unknown as MessageEventSource, origin: "null" }));
}
const saved = (ws: string): string[][] => (JSON.parse(localStorage.getItem(projectsKey(ws)) ?? "{\"projects\":[]}") as ProjectsState).projects.map((p) => p.items.map((i) => i.id));

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  contexts.value = { active: { workspace: "local:w1" }, local: [{ id: "local:w1", name: "Personal" }, { id: "local:w2", name: "Work" }], accounts: [] } as never;
  projectsLocked.value = false; labKin.value = false; labProjects.value = true;
  projectsState.value = state(project(1, ["open:a.md"]), project(2, ["open:x/", "open:a.md"]));
  localStorage.setItem(projectsKey("local:w2"), serializeProjects(state(project(3, ["open:a.md"]))));
  wireProjectMoves();
});
afterEach(() => { for (const r of regs.splice(0)) r.unregister(); labProjects.value = false; projectsLocked.value = false; projectsState.value = emptyProjects(); contexts.value = null; localStorage.clear(); });

describe("a move the person made in Files", () => {
  it("is followed in every project of that workspace, and kept", () => {
    frame(F, "local:w1")("a.md", "x/b.md");
    expect(projectsState.value.projects.map((p) => p.items.map((i) => i.id))).toEqual([["open:x/b.md"], ["open:x/", "open:x/b.md"]]);
    expect(saved("local:w1")).toEqual([["open:x/b.md"], ["open:x/", "open:x/b.md"]]);
    expect(saved("local:w2")).toEqual([["open:a.md"]]);
  });
  it("in another workspace changes that one's projects only", () => {
    const was = projectsState.value;
    frame(F, "local:w2")("a.md", "b.md");
    expect(saved("local:w2")).toEqual([["open:b.md"]]);
    expect(projectsState.value).toBe(was);
  });
  it("is not taken from another app, with the switch off, or into projects a newer Mini saved", () => {
    const was = projectsState.value;
    frame(E, "local:w1")("a.md", "b.md");
    frame(F, "")("a.md", "b.md");
    labProjects.value = false;
    frame(F, "local:w1")("a.md", "b.md");
    labProjects.value = true; projectsLocked.value = true;
    frame(F, "local:w1")("a.md", "b.md");
    localStorage.setItem(projectsKey("local:w2"), "{\"v\":99}");
    frame(F, "local:w2")("a.md", "b.md");
    expect(projectsState.value).toBe(was);
    expect(localStorage.getItem(projectsKey("local:w2"))).toBe("{\"v\":99}");
  });
  it("from Mini's bar is followed by Files' own answer", () => {
    expect(noteProjectBarMove({ appId: F, id: "files.move.v1" }, { path: "x/a.md", from: "a.md" }, "local:w1")).toBe(true);
    expect(projectsState.value.projects[0]?.items[0]?.id).toBe("open:x/a.md");
    for (const [a, out] of [[{ appId: F, id: "files.trash.v1" }, { path: "b", from: "x/a.md" }], [{ appId: E, id: "files.move.v1" }, { path: "b", from: "x/a.md" }], [{ appId: F, id: "files.move.v1" }, { path: "../b", from: "x/a.md" }], [{ appId: F, id: "files.move.v1" }, null]] as const) expect(noteProjectBarMove(a, out, "local:w1")).toBe(false);
  });
});
