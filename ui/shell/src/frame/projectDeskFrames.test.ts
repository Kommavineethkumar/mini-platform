// @vitest-environment happy-dom
import { DESK_COMMAND as HEARD, parseProjectDesk } from "@mini/kit";
import { describe, expect, it } from "vitest";
import { parseAppMessage } from "../state/bridgeMsg";
import type { Project } from "../state/projects";
import { DESK_COMMAND, deskWord } from "./projectDeskFrames";

const E = "dev.mini.editor", T = "dev.mini.terminal";
const win = {};
const project = (o: Partial<Project>): Project => ({ id: "pj_1", name: "Shop", color: "blue", apps: [], items: [], openedAt: 0, createdAt: 0, ...o });
const shop = project({ env: { kind: "development", folder: "shop", vars: [{ name: "PORT", value: "3000" }], setup: ["pnpm i"] }, items: [
  { appId: E, id: "src/a.ts", kind: "item", title: "a.ts", addedAt: 0 },
  { appId: T, id: "s1", kind: "session", title: "server", addedAt: 0 },
  { appId: "dev.mini.browser", id: "t1", kind: "tab", title: "Bank", url: "https://bank.test/", addedAt: 0 },
] as Project["items"] });
const word = (over: Partial<Parameters<typeof deskWord>[0]> = {}, app = E) => deskWord({ workspace: "local:1", here: shop, projects: [shop, project({ id: "pj_2", name: "Trip", team: "tp" })], names: true, ...over }, app);

describe("what the Editor and Terminal hear of the projects", () => {
  it("is each project with that app's own ids, read back as said", () => {
    expect(HEARD).toBe(DESK_COMMAND);
    const heard = parseProjectDesk(word());
    expect(heard).toMatchObject({ workspace: "local:1", here: { id: "pj_1", name: "Shop", folder: "shop" }, projects: [{ id: "pj_1" }, { id: "team:tp", name: "Trip" }] });
    expect([...(heard?.here?.ids ?? [])]).toEqual(["src/a.ts"]);
    expect([...(parseProjectDesk(word({}, T))?.here?.ids ?? [])]).toEqual(["s1"]);
    expect(JSON.stringify(word())).not.toMatch(/s1|t1|Bank|bank|PORT|3000|pnpm/);
  });
  it("leaves names and folders out while someone may be looking, and keeps which one it is", () => {
    const quiet = word({ names: false });
    expect(JSON.stringify(quiet)).not.toMatch(/Shop|Trip|"shop"/);
    expect(parseProjectDesk(quiet)?.here).toMatchObject({ id: "pj_1", name: "" });
  });
  it("says to Terminal that there are variables, where they can be set, and never which", () => {
    const vars = (app: string, o = {}) => parseProjectDesk(word({ vars: true, ...o }, app))?.projects.map((p) => !!p.vars);
    expect([vars(T), vars(E), vars(T, { vars: false }), vars(T, { names: false })]).toEqual([[true, false], [false, false], [false, false], [false, false]]);
    expect(JSON.stringify(word({ vars: true }, T))).not.toMatch(/PORT|3000|pnpm/);
  });
  it("reads a pick, and nothing else", () => {
    const read = (project: unknown) => parseAppMessage({ data: { mini: 1, type: "project.go", project }, source: win, origin: "null" }, win);
    expect(read("pj_1")).toEqual({ type: "project.go", project: "pj_1" });
    expect(read(null)).toEqual({ type: "project.go", project: null });
    for (const bad of [undefined, "", 3, {}, "x".repeat(201)]) expect(read(bad)).toBeNull();
  });
});
