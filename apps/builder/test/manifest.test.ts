import { describe, expect, it } from "vitest";
import { checkManifest } from "@mini/sdk/vite";
import manifest from "../manifest.json";
import { CAPABILITY_IDS } from "../src/core/capabilities";
import worker from "../src/worker";

describe("Builder's own manifest", () => {
  it("is valid for the SDK's check", () => {
    expect(checkManifest(manifest)).toEqual([]);
  });
  it("is Mini's own app: dev.mini.builder, publisher mini, category developer", () => {
    expect(manifest).toMatchObject({ schema: "mini.app/v1", id: "dev.mini.builder", name: "Builder", category: "developer", publisher: { id: "mini", name: "Mini" } });
  });
  it("asks for storage, one workspace folder, other apps' actions (to reach Agent), the project portal, a model, opening Creative or Canvas for a hand-off, a list of your apps in the sidebar, and which website data and website APIs there are, and has a page and a headless worker", () => {
    expect(manifest.capabilities.map((c) => c.id)).toEqual(["storage.kv", "host.fs", "actions.invoke", "portal.api", "model", "shell.views", "shell.sidebar", "web.data", "web.api", "shared.data"]);
    expect(manifest.capabilities.every((c) => c.reason.length > 10)).toBe(true);
    expect(manifest.capabilities.every((c) => (CAPABILITY_IDS as readonly string[]).includes(c.id))).toBe(true);
    expect(manifest.capabilities[1]).toMatchObject({ roots: ["${workspace}"], mode: "rw" });
    expect(manifest.entry).toEqual({ ui: "ui/index.html", worker: "worker.js" });
  });
  it("answers every action in its worker, without a page, and none of them reaches past this computer", () => {
    const ids = manifest.actions.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const a of manifest.actions) {
      expect(a.id, a.id).toMatch(/^builder\.[a-z]+\.[a-z]+(\.[a-z]+)*\.v\d+$/i);
      expect(a.handler, a.id).toBe("worker");
      expect(["none", "local"], a.id).toContain(a.sideEffect);
      expect((worker as Record<string, unknown>)[a.id], a.id).toBeTypeOf("function");
    }
  });
  it("asks for the person's model, to write the app they describe", () => {
    expect(manifest.capabilities.find((c) => c.id === "model")).toEqual({ id: "model", reason: "Write and change your app from what you describe." });
  });
  it("opens other apps only to hand them work the person chose to send", () => {
    expect(manifest.capabilities.find((c) => c.id === "shell.views")?.reason).toMatch(/Get feedback in a session or Put on a board/);
  });
  it("opens as a full page and in a pane", () => {
    expect(manifest.views).toEqual([{ id: "main", title: "Builder", slots: ["full-page", "pane"], default: "full-page" }]);
  });
});
