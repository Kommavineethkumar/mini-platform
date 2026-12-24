import { checkWidgetData } from "@mini/sdk";
import { checkManifest } from "@mini/sdk/vite";
import { ICONS } from "@mini/kit";
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { APP_ID } from "../src/core/types";
import worker from "../src/worker";

describe("manifest", () => {
  it("is valid, and is what the code says it is", () => {
    expect(checkManifest(manifest)).toEqual([]);
    expect(manifest).toMatchObject({ id: APP_ID, name: "Tests", version: "1.4.0", category: "developer" });
  });
  it("asks for the network, a vault, the Browser's page checks, a schedule, a notice, a port of this computer and storage, and nothing else", () => {
    expect(manifest.capabilities.map((c) => c.id)).toEqual(["net.fetch", "vault", "actions.invoke", "shell.views", "schedule", "notify", "net.listen", "storage.kv"]);
    expect(manifest.capabilities[2]).toMatchObject({ actions: ["browser.checks.list.v1", "browser.checks.run.v1"] });
    expect(manifest.capabilities[0]).toMatchObject({ hosts: ["*", "localhost", "127.0.0.1", "::1"], askLocal: true });
  });
  it("answers every worker action, and says honestly what each does", () => {
    const actions = manifest.actions as { id: string; handler: string; sideEffect: string }[];
    // `describeCall` is no action: only the host calls it, before it asks the person about the Agent's run.
    expect(actions.filter((a) => a.handler === "worker").map((a) => a.id).sort()).toEqual(Object.keys(worker).filter((k) => k !== "describeCall").sort());
    expect(manifest.actions.filter((a) => "asks" in a).map((a) => [a.id, a.asks])).toEqual([["testing.run.v1", "every-time"]]);
    expect(Object.fromEntries(actions.map((a) => [a.id, a.sideEffect]))).toMatchObject({ "testing.collections.v1": "none", "testing.results.v1": "none", "testing.run.v1": "external", "testing.request.open.v1": "local" });
  });
  it("has commands and a widget Mini can draw", () => {
    expect(manifest.launcher.commands.map((c) => c.title)).toEqual(["Run a set of tests", "New API request"]);
    for (const c of manifest.launcher.commands) expect(ICONS[c.icon as keyof typeof ICONS], c.icon).toBeTruthy();
    const [w] = manifest.widgets;
    expect(checkWidgetData(w?.preview)).toBeNull();
    expect(w).toMatchObject({ action: "testing.widget.tests.v1", needs: ["storage.kv"], privacy: "private" });
    expect(JSON.stringify(w?.preview).length).toBeLessThan(1024);
  });
});
