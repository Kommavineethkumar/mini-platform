import { afterEach, describe, expect, it, vi } from "vitest";
import { inProjectFirst, PROJECT_COMMAND, parseProjectHere, setProjectHere, watchProjectHere } from "../src/projectHere";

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
});
