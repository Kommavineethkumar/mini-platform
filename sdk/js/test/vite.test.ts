import { describe, expect, it } from "vitest";
import { checkManifest } from "../src/vite";

const ok = {
  schema: "mini.app/v1", id: "dev.mini.notes", name: "Notes", version: "1.0.0", publisher: { id: "mini", name: "Mini" }, entry: { ui: "ui/index.html" },
  views: [{ id: "main", title: "Notes", slots: ["pane"] }], actions: [{ id: "notes.list.v1", sideEffect: "none", handler: "worker" }],
};
describe("checkManifest", () => {
  it("accepts a good manifest", () => expect(checkManifest(ok)).toEqual([]));
  it("reports what the host would reject", () => {
    const p = checkManifest({ ...ok, schema: "x", id: "A", version: "1", views: [{ id: "m" }], actions: [{ id: "bad", sideEffect: "huge", handler: "cloud" }, { id: "a.b.v1", sideEffect: "none", handler: "ui" }, { id: "a.b.v1", sideEffect: "none", handler: "ui" }] });
    expect(p.join("\n")).toMatch(/schema[\s\S]*id must be[\s\S]*semver[\s\S]*views\[0\][\s\S]*actions\[0\]\.id[\s\S]*sideEffect[\s\S]*handler[\s\S]*duplicate action id a\.b\.v1/);
  });
});
