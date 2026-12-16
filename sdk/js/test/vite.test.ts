import { describe, expect, it } from "vitest";
import { checkManifest } from "../src/vite";

const ok = {
  schema: "mini.app/v1", id: "dev.mini.notes", name: "Notes", version: "1.0.0", publisher: { id: "mini", name: "Mini" }, entry: { ui: "ui/index.html" },
  views: [{ id: "main", title: "Notes", slots: ["pane"] }], actions: [{ id: "notes.list.v1", sideEffect: "none", handler: "worker" }],
};
describe("checkManifest", () => {
  it("accepts a good manifest", () => expect(checkManifest(ok)).toEqual([]));
  it("accepts 1 to 12 distinct .svg icon layers and refuses the rest", () => {
    expect(checkManifest({ ...ok, iconLayers: ["icon/a.svg"] })).toEqual([]);
    expect(checkManifest({ ...ok, iconLayers: Array.from({ length: 12 }, (_, i) => `icon/${i}.svg`) })).toEqual([]);
    expect(checkManifest({ ...ok, iconLayers: [] })).toContain("iconLayers needs 1 to 12 entries");
    expect(checkManifest({ ...ok, iconLayers: Array.from({ length: 13 }, (_, i) => `icon/${i}.svg`) })).toContain("iconLayers needs 1 to 12 entries");
    expect(checkManifest({ ...ok, iconLayers: ["icon/a.svg", "icon/a.svg"] })).toContain("iconLayers lists a file twice");
    for (const bad of ["../x.svg", "/x.svg", "a\\b.svg", "./x.svg", "icon/a.png", "a//b.svg", "C:x.svg", 3]) {
      expect(checkManifest({ ...ok, iconLayers: [bad] }).length, String(bad)).toBe(1);
    }
  });
  it("reports what the host would reject", () => {
    const p = checkManifest({ ...ok, schema: "x", id: "A", version: "1", views: [{ id: "m" }], actions: [{ id: "bad", sideEffect: "huge", handler: "cloud" }, { id: "a.b.v1", sideEffect: "none", handler: "ui" }, { id: "a.b.v1", sideEffect: "none", handler: "ui" }] });
    expect(p.join("\n")).toMatch(/schema[\s\S]*id must be[\s\S]*semver[\s\S]*views\[0\][\s\S]*actions\[0\]\.id[\s\S]*sideEffect[\s\S]*handler[\s\S]*duplicate action id a\.b\.v1/);
  });
  it("checks widgets and intents", () => {
    const good = { ...ok, widgets: [{ id: "w", title: "W", action: "notes.list.v1", sizes: ["s"], defaultSize: "s", refreshSec: 60 }], intents: [{ intent: "create.note", title: "New", view: "main" }] };
    expect(checkManifest(good)).toEqual([]);
    const p = checkManifest({ ...ok, actions: [...ok.actions, { id: "notes.create.v1", sideEffect: "local", handler: "worker" }],
      widgets: [{ id: "w", title: "W", action: "notes.create.v1", refreshSec: 5 }], intents: [{ intent: "share.url", title: "X", action: "notes.list.v1", view: "main" }, { intent: "x", title: "Y", view: "nope" }] });
    expect(p.join("\n")).toMatch(/sideEffect "none"[\s\S]*refreshSec[\s\S]*exactly one[\s\S]*intents\[1\]\.intent[\s\S]*not one of this app's views/);
  });
});
