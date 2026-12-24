import { afterEach, describe, expect, it, vi } from "vitest";
import { inProjectFirst, keepInProject, onProjectHere, PROJECT_COMMAND, parseProjectHere, projectHere, setProjectHere, watchProjectHere } from "../src/projectHere";

afterEach(() => setProjectHere(null));
describe("the project an app hears of", () => {
  it("reads what the shell sends, and nothing else", () => {
    const p = parseProjectHere({ name: " Trip ", color: "#0a84ff", ids: ["a", 3, "", "b"], pages: [{ id: "t", title: "", url: "https://a.test/" }, { id: "x", url: "javascript:alert(1)" }, null] });
    expect(p).toMatchObject({ name: "Trip", color: "#0a84ff", pages: [{ id: "t", title: "https://a.test/", url: "https://a.test/" }] });
    expect([...(p?.ids ?? [])]).toEqual(["a", "b"]);
    expect(parseProjectHere({ name: "T", ids: [], color: "url(x)" })?.color).toBe("");
    expect(parseProjectHere({ name: "T", ids: [], folder: "app" })?.folder).toBe("app");
    for (const folder of ["", 4, "x".repeat(600)]) expect(parseProjectHere({ name: "T", ids: [], folder })).not.toHaveProperty("folder");
    for (const bad of [null, undefined, {}, { name: "T" }, { ids: ["a"] }, "x"]) expect(parseProjectHere(bad)).toBeNull();
  });
  it("keeps the project's id only when it reads as one", () => {
    expect(parseProjectHere({ key: "team:p-1", name: "T", ids: [] })?.key).toBe("team:p-1");
    for (const key of [undefined, "", 4, "a b", "../x", "x".repeat(121)]) expect(parseProjectHere({ key, name: "T", ids: [] })).not.toHaveProperty("key");
  });
  it("tells code that is not drawing, at once and until it stops listening", () => {
    const heard: (string | undefined)[] = [];
    const stop = onProjectHere((p) => heard.push(p?.name));
    setProjectHere(parseProjectHere({ name: "T", ids: [] }));
    expect(projectHere()?.name).toBe("T");
    stop();
    setProjectHere(null);
    expect(heard).toEqual([undefined, "T"]);
  });
  it("listens to its own command only, and forgets on {}", () => {
    let say: (c: { name: string; args?: unknown }) => void = () => {};
    watchProjectHere({ on: vi.fn((_: "command", fn: typeof say) => { say = fn; return () => {}; }) } as never);
    const list = [{ id: "a" }, { id: "b" }, { id: "c" }];
    const p = parseProjectHere({ name: "T", ids: ["c", "a"], color: "" });
    expect(inProjectFirst(list, p, (x) => x.id)).toEqual({ inside: [{ id: "a" }, { id: "c" }], rest: [{ id: "b" }] });
    expect(inProjectFirst(list, null, (x) => x.id)).toEqual({ inside: [], rest: list });
    say({ name: "labs.other", args: { name: "T", ids: [] } });
    say({ name: PROJECT_COMMAND, args: { name: "T", ids: ["a"] } });
    say({ name: PROJECT_COMMAND, args: {} });
  });
  it("says which thing it made, to the shell only", () => {
    const post = vi.fn();
    vi.stubGlobal("window", { parent: { postMessage: post } });
    keepInProject("app:1", "pj_aaaaaaaa");
    keepInProject("app:2");
    expect(post.mock.calls.map(([m]) => m)).toEqual([{ mini: 1, type: "project.keep", id: "app:1", project: "pj_aaaaaaaa" }, { mini: 1, type: "project.keep", id: "app:2" }]);
    vi.unstubAllGlobals();
  });
});
