import { describe, expect, it } from "vitest";
import { checkManifest } from "@mini/sdk/vite";
import manifest from "../manifest.json";
import { CAPABILITY_IDS } from "../src/core/capabilities";

describe("Builder's own manifest", () => {
  it("is valid for the SDK's check", () => {
    expect(checkManifest(manifest)).toEqual([]);
  });
  it("is Mini's own app: dev.mini.builder, publisher mini, category developer", () => {
    expect(manifest).toMatchObject({ schema: "mini.app/v1", id: "dev.mini.builder", name: "Builder", category: "developer", publisher: { id: "mini", name: "Mini" } });
  });
  it("asks for storage, one workspace folder, other apps' actions (to reach Agent), the project portal, a model, opening Creative or Canvas for a hand-off, a list of your apps in the sidebar, and which website data and website APIs there are, and has a headless worker for its Drafts widget, for starting a draft, for finding a ready-made app and making one from it, for looking at a drawing, for finding an app and leaving a change with it, for finding one in the launcher, for the ready-made apps there, and for keeping an app from another workspace and reading one to be copied so", () => {
    expect(manifest.capabilities.map((c) => c.id)).toEqual(["storage.kv", "host.fs", "actions.invoke", "portal.api", "model", "shell.views", "shell.sidebar", "web.data", "web.api"]);
    expect(manifest.capabilities.every((c) => c.reason.length > 10)).toBe(true);
    expect(manifest.capabilities.every((c) => (CAPABILITY_IDS as readonly string[]).includes(c.id))).toBe(true);
    expect(manifest.capabilities[1]).toMatchObject({ roots: ["${workspace}"], mode: "rw" });
    expect(manifest.entry).toEqual({ ui: "ui/index.html", worker: "worker.js" });
    expect(manifest.actions.map((a) => [a.id, a.sideEffect, a.handler])).toEqual([["builder.launcher.apps.v1", "none", "worker"], ["builder.widget.drafts.v1", "none", "worker"], ["builder.drawing.look.v1", "none", "worker"], ["builder.draft.create.v1", "local", "worker"], ["builder.starters.find.v1", "none", "worker"], ["builder.starter.use.v1", "local", "worker"], ["builder.launcher.make.v1", "none", "worker"], ["builder.apps.list.v1", "none", "worker"], ["builder.app.change.v1", "local", "worker"], ["builder.app.take.v1", "local", "worker"], ["builder.app.copies.v1", "none", "worker"], ["builder.app.parcel.v1", "none", "worker"], ["builder.app.move.v1", "local", "worker"], ["builder.vibe.check.v1", "none", "worker"], ["builder.app.check.v1", "none", "worker"], ["builder.app.fix.v1", "local", "worker"]]);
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
