// The person's quick links in Mini's launcher.
import { createTestHost } from "@mini/sdk/testing";
import { checkLauncherScreen, launcherActionAllowed, launcherSearchOf, type LauncherItem } from "@mini/types/launcher";
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { DOC_KEY } from "../src/core/doc";
import worker from "../src/worker";

const widget = (id: string, links: unknown[]) => ({ id, ref: { t: "builtin", id: "links" }, size: "m", input: { links } });
const doc = {
  v: 1, edited: true, seeded: [], customs: {}, items: [
    widget("w1", [{ id: "a", title: "Rota", url: "https://sheets.example/rota" }, { id: "b", title: "Library", app: "core", view: "library" }, { id: "c", title: "", url: "https://www.wiki.example/" }]),
    widget("w2", [{ id: "d", title: "Rota again", url: "https://sheets.example/rota" }, { id: "e", title: "Login", url: "https://me:secret@site.example/" }, { id: "f", title: "Odd", url: "javascript:alert(1)" }, null]),
  ],
};
const host = () => createTestHost({ manifest, kv: { [DOC_KEY]: doc }, actor: { kind: "user" } });
type Found = { items: LauncherItem[] };

describe("quick links in the launcher", () => {
  it("are found by title or site, each address once, and Return opens it", async () => {
    const out = await host().run(worker, "dashboard.launcher.links.v1", { query: "rota" }) as unknown as Found;
    expect([launcherSearchOf(manifest)?.action, checkLauncherScreen(out)]).toEqual(["dashboard.launcher.links.v1", null]);
    expect(out.items.map((i) => [i.title, i.subtitle, i.actions?.[0]])).toMatchObject([["Rota", "sheets.example", { do: "link", url: "https://sheets.example/rota" }], ["wiki.example", undefined, { do: "link", url: "https://www.wiki.example/" }]]);
    for (const a of out.items.flatMap((i) => i.actions ?? [])) expect(launcherActionAllowed(manifest, a), a.title).toBe(true);
  });
  it("are told to nobody but the person, and an address with a sign-in in it to no one", async () => {
    expect(JSON.stringify(await host().run(worker, "dashboard.launcher.links.v1", {}))).not.toContain("secret");
    for (const who of [{ actor: { kind: "agent", runId: "r", appId: "dev.mini.agent" } }, { actor: { kind: "app", appId: "dev.other" } }, { task: "run_1" }] as const) {
      expect((await host().run(worker, "dashboard.launcher.links.v1", {}, who) as unknown as Found).items).toEqual([]);
    }
  });
});
