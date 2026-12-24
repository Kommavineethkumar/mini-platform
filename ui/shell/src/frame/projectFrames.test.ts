// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { projectWord } from "./projectFrames";
import { PROJECT_COMMAND } from "./projectFrames";
import { PROJECT_COMMAND as HEARD } from "@mini/kit";
import type { Project } from "../state/projects";

const B = "dev.mini.browser", N = "dev.mini.notes";
const p = { id: "pj_1", name: "Trip", color: "blue", apps: [], openedAt: 0, createdAt: 0, items: [
  { appId: B, id: "t1", kind: "tab", title: "Tram", url: "https://a.test/", addedAt: 0 },
  { appId: N, id: "n1", kind: "item", title: "Packing list", addedAt: 0 },
  { appId: "dev.mini.agent", id: "c1", kind: "chat", title: "Plan", addedAt: 0 },
] } as unknown as Project;

describe("what an app is told of the project", () => {
  it("is its own things and never another app's", () => {
    expect(HEARD).toBe(PROJECT_COMMAND);
    expect(projectWord(p, N)).toMatchObject({ name: "Trip", ids: ["n1"] });
    expect(JSON.stringify(projectWord(p, N))).not.toMatch(/Tram|Packing|t1|c1/);
    expect(projectWord(p, B)).toMatchObject({ ids: ["t1"], pages: [{ id: "t1", title: "Tram", url: "https://a.test/" }] });
  });
  it("tells the Browser alone the project's folder, from the workspace's own", () => {
    const at = (folder: string, app = B, root: string | undefined = "/home/me/work") => projectWord({ ...p, env: { kind: "other", folder, vars: [], setup: [] } }, app, root).folder;
    expect(at("marketing")).toBe("marketing");
    expect(at("/home/me/work/marketing/q3/")).toBe("marketing/q3");
    expect(at("marketing", N)).toBeUndefined();
    for (const out of ["/home/me/other", "/home/me/work2/x", "../x", "a/../../x", "~/work/x", ".git", "/home/me/work"]) expect(at(out), out).toBeUndefined();
    expect(at("/home/me/work/x", B, "")).toBeUndefined();
    expect(at("C:\\Users\\me\\work\\x", B, "C:\\Users\\me\\work")).toBe("x");
    expect(projectWord(p, B, "/home/me/work")).not.toHaveProperty("folder");
  });
  it("is nothing for an app with nothing in it, for the Agent, for other apps, and with no project", () => {
    expect(projectWord(p, "dev.mini.creative")).toEqual({});
    expect(projectWord(p, "dev.mini.agent")).toEqual({});
    expect(projectWord({ ...p, items: p.items.map((i) => ({ ...i, appId: "com.someone.app" })) }, "com.someone.app")).toEqual({});
    expect(projectWord(null, N)).toEqual({});
  });
});
