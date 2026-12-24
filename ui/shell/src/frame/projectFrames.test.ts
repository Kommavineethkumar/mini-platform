// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { projectFolder, projectWord } from "./projectFrames";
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
  it("is nothing for an app with nothing in it, for the Agent, for other apps, and with no project", () => {
    expect(projectWord(p, "dev.mini.creative")).toEqual({});
    expect(projectWord(p, "dev.mini.agent")).toEqual({});
    expect(projectWord({ ...p, items: p.items.map((i) => ({ ...i, appId: "com.someone.app" })) }, "com.someone.app")).toEqual({});
    expect(projectWord(null, N)).toEqual({});
  });
});

describe("what Files is told", () => {
  const F = "dev.mini.files";
  const env = (folder: string) => ({ kind: "development" as const, folder, vars: [], setup: [] });
  it("is its files, and the folder the work is in when the workspace holds it", () => {
    const withFile = { ...p, items: [...p.items, { appId: F, id: "open:a.md", kind: "item" as const, title: "a.md", addedAt: 0 }] };
    expect(projectWord(withFile, F)).toEqual({ name: "Trip", color: expect.any(String), ids: ["open:a.md"] });
    expect(projectWord({ ...p, env: env("/home/v/work/app") }, F, "/home/v/work")).toMatchObject({ ids: [], folder: "app" });
    expect(projectWord({ ...p, env: env("/home/v/work/app") }, N, "/home/v/work")).not.toHaveProperty("folder");
    // Where anything else is on this computer is not told, nor is a project with nothing for Files.
    expect(projectWord({ ...p, env: env("/home/v/other") }, F, "/home/v/work")).toEqual({});
  });
  it("is never a full path", () => {
    expect(projectFolder("app/web/", undefined)).toBe("app/web");
    expect(projectFolder("C:\\work\\app", "C:\\work\\")).toBe("app");
    for (const [f, root] of [["/a/b", undefined], ["~/a", "/home/v"], ["/work2/a", "/work"], ["/work", "/work"], ["/work/", "/work"], ["/", "/work"], [".", "/work"], ["", "/work"]] as const) expect(projectFolder(f, root)).toBe("");
  });
});
