// @vitest-environment happy-dom
import { type ComponentChild, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProjectChip } from "../src/projectChip";
import { askDeskVars, DESK_COMMAND, DESK_PUT, DESK_VARS_DONE, deskFolderIn, deskProjectAt, deskProjectOf, goToProject, hearDesk, onDeskPut, onDeskVars, onProjectDesk, parseProjectDesk, projectDeskNow, sayDeskSessions, setProjectDesk, watchProjectDesk } from "../src/projectDesk";

const root = document.body.appendChild(document.createElement("div"));
const draw = (what: ComponentChild) => act(() => render(what, root));
const chip = () => root.querySelector<HTMLButtonElement>(".mini-project-chip");
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
const press = (el: HTMLElement | null | undefined) => act(() => el?.click());
afterEach(async () => { await draw(null); setProjectDesk(null); });
const word = { workspace: "local:1", here: "b", projects: [
  { id: "a", name: "Shop", color: "#0a84ff", folder: " shop ", ids: ["x", 3, "", "y"] },
  { id: "b", name: "Trip", color: "url(x)", ids: ["y"] }, { name: "no id" }, null,
] };

describe("a project's own files and terminals, as an app hears of them", () => {
  it("reads what the shell sends, and nothing else", () => {
    const d = parseProjectDesk(word);
    expect(d?.projects.map((p) => [p.id, p.color, p.folder, [...p.ids]])).toEqual([["a", "#0a84ff", "shop", ["x", "y"]], ["b", "", undefined, ["y"]]]);
    expect(d?.here?.name).toBe("Trip");
    expect(parseProjectDesk({ ...word, here: "gone" })?.here).toBeNull();
    for (const bad of [null, undefined, {}, { workspace: "x" }, { projects: [] }, "x"]) expect(parseProjectDesk(bad)).toBeNull();
  });
  it("says the project a thing is of: the one the person is in first", () => {
    const d = parseProjectDesk(word);
    expect(deskProjectOf(d, "y")?.id).toBe("b");
    expect(deskProjectOf(d, "x")?.id).toBe("a");
    expect(deskProjectOf(d, "z")).toBeNull();
    expect(deskProjectOf(null, "x")).toBeNull();
  });
  it("says the project a file is in by its folder too, the deepest one, and by hand first", () => {
    const at = (folder?: string) => deskFolderIn({ folder });
    expect([at("shop"), at("./shop/"), at("${workspace}/shop/api"), at("a\\b")]).toEqual(["shop", "shop", "shop/api", "a/b"]);
    expect([at(), at("."), at("${workspace}"), at("/srv/shop"), at("~/shop"), at("C:\\shop"), at("../shop"), at("${home}/x")]).toEqual(Array(8).fill(null));
    const d = parseProjectDesk({ workspace: "w", here: null, projects: [{ id: "a", name: "Shop", folder: "shop", ids: [] }, { id: "b", name: "API", folder: "shop/api", ids: ["shop/readme.md"] }] });
    const of = (path: string) => deskProjectAt(d, path)?.name ?? null;
    expect([of("shop/a.ts"), of("shop/api/a.ts"), of("shop/readme.md"), of("shopping/a.ts"), of("a.ts")]).toEqual(["Shop", "API", "API", null, null]);
  });
  it("hears its own command only, and forgets on {}", () => {
    let say: (c: { name: string; args?: unknown }) => void = () => {};
    watchProjectDesk({ on: vi.fn((_: "command", fn: typeof say) => { say = fn; return () => {}; }) } as never);
    const heard = vi.fn(), off = onProjectDesk(heard);
    say({ name: "labs.project", args: word });
    expect(projectDeskNow()).toBeNull();
    say({ name: DESK_COMMAND, args: word });
    expect(projectDeskNow()?.here?.id).toBe("b");
    say({ name: DESK_COMMAND, args: {} });
    expect(projectDeskNow()).toBeNull();
    off(); say({ name: DESK_COMMAND, args: word });
    expect(heard).toHaveBeenCalledTimes(2);
  });
  it("hears what the sidebar did to a session and how its variables went, only when it reads, and says its own to the shell", () => {
    const put = vi.fn(), done = vi.fn(), offs = [onDeskPut(put), onDeskVars(done)], ok = { workspace: "w", project: "a", sessions: ["s", 3], in: false };
    hearDesk({ name: DESK_PUT, args: ok });
    for (const args of [null, {}, { ...ok, in: 1 }, { ...ok, sessions: "s" }, { ...ok, project: 3 }]) hearDesk({ name: DESK_PUT, args });
    hearDesk({ name: DESK_VARS_DONE, args: { session: "s", set: "yes" } }); hearDesk({ name: DESK_VARS_DONE, args: { set: true } });
    for (const off of offs) off();
    hearDesk({ name: DESK_PUT, args: ok });
    expect([put.mock.calls, done.mock.calls]).toEqual([[[{ ...ok, sessions: ["s"] }]], [[{ session: "s", set: false }]]]);
    expect(parseProjectDesk({ workspace: "w", projects: [{ id: "a", vars: true }, { id: "b", vars: ["PORT"] }] })?.projects.map((p) => p.vars)).toEqual([true, undefined]);
    const to = { postMessage: vi.fn() };
    sayDeskSessions({ s: "a" }, to); askDeskVars("s", "a", to);
    expect(to.postMessage.mock.calls.map((c) => c[0])).toEqual([{ mini: 1, type: "project.sessions", sessions: { s: "a" } }, { mini: 1, type: "project.vars", session: "s", project: "a" }]);
  });
  it("says a pick to the shell, never to itself", () => {
    const to = { postMessage: vi.fn() };
    goToProject("a", to); goToProject(null, to);
    expect(to.postMessage.mock.calls.map((c) => c[0])).toEqual([{ mini: 1, type: "project.go", project: "a" }, { mini: 1, type: "project.go", project: null }]);
  });
});

describe("the project at the front of the tabs", () => {
  it("names it, lists the others with what is open there, and goes to the one picked", async () => {
    const go = vi.fn();
    await draw(<ProjectChip desk={parseProjectDesk(word)} openIn={(id) => (id === "a" ? "3 files" : "")} onGo={go} />);
    expect(chip()?.getAttribute("aria-label")).toBe("Project: Trip");
    await press(chip());
    expect(rows().map((r) => r.textContent)).toEqual(["Shop, 3 files", "Trip", "Everything"]);
    expect(rows()[1]?.getAttribute("aria-current")).toBe("true");
    await press(rows()[0]);
    expect(go).toHaveBeenCalledWith("a");
    await press(chip());
    await press(rows()[1]);
    expect(go).toHaveBeenCalledTimes(1);
  });
  it("is not there without projects, and says no name that was left out", async () => {
    await draw(<ProjectChip desk={null} openIn={() => ""} />);
    expect(chip()).toBeNull();
    await draw(<ProjectChip desk={parseProjectDesk({ workspace: "w", here: null, projects: [] })} openIn={() => ""} />);
    expect(chip()).toBeNull();
    await draw(<ProjectChip desk={parseProjectDesk({ workspace: "w", here: "a", projects: [{ id: "a", name: "", ids: [] }] })} openIn={() => ""} />);
    expect(chip()?.getAttribute("aria-label")).toBe("Project: A project");
  });
});
