// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { pagesWord, PROJECT_PAGES_COMMAND, projectKey, projectWord } from "./projectFrames";
import { PROJECT_COMMAND } from "./projectFrames";
import { parseProjectPages, PROJECT_COMMAND as HEARD, PROJECT_PAGES_COMMAND as HEARD_PAGES } from "@mini/kit";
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
  it("is which project it is for the Browser alone, the same before and after a team's project is the person's too", () => {
    expect(projectWord(p, B)).toMatchObject({ key: "pj_1" });
    expect(projectWord(p, N)).not.toHaveProperty("key");
    expect(projectKey({ id: "team:p9", team: "p9" })).toBe("team:p9");
    expect(projectKey({ id: "pj_2", team: "p9" })).toBe("team:p9");
  });
  it("is nothing for an app with nothing in it, for the Agent, for other apps, and with no project", () => {
    expect(projectWord(p, "dev.mini.creative")).toEqual({});
    expect(projectWord(p, "dev.mini.agent")).toEqual({});
    expect(projectWord({ ...p, items: p.items.map((i) => ({ ...i, appId: "com.someone.app" })) }, "com.someone.app")).toEqual({});
    expect(projectWord(null, N)).toEqual({});
  });
});

describe("what the Browser is told of every project's pages", () => {
  it("is the ids of its own tabs and nothing else, once each, and nothing with the switch off", () => {
    expect(HEARD_PAGES).toBe(PROJECT_PAGES_COMMAND);
    const other = { items: [...p.items, { appId: B, id: "t2", kind: "tab", title: "Hotel", url: "https://b.test/", addedAt: 0 }] } as unknown as Project;
    const word = pagesWord(true, [p, other]);
    expect(word).toEqual({ ids: ["t1", "t2"] });
    expect(parseProjectPages(word)).toEqual(new Set(["t1", "t2"]));
    expect(pagesWord(false, [p])).toEqual({});
    expect(parseProjectPages({})).toBeNull();
    expect(parseProjectPages({ ids: [] })).toEqual(new Set());
  });
});
