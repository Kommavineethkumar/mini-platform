// @vitest-environment happy-dom
import { afterEach, expect, it } from "vitest";
import type { ShellApp } from "../api/client";
import { ISLAND_ID, VOICE_ISLAND_ID } from "./island";
import { launcher, launcherApps, launcherGroups, sidebarAppSet } from "./launcher";
import { numberedTiles } from "./launcherModel";
import { apps, contexts } from "./store";

function app(id: string, name: string, scope: ShellApp["scope"] = { kind: "user" }): ShellApp {
  return {
    id, scope, version: "1.0.0", required: false, enabled: true, source: "local", installedAt: 0, sha256: "", dir: "",
    manifest: { id, name, version: "1.0.0", publisher: { id: "test", name: "Test" }, actions: [], capabilities: [],
      views: [{ id: "main", title: name, slots: ["pane"] }], entry: { ui: "index.html" } },
  };
}

afterEach(() => {
  apps.value = [];
  contexts.value = null;
  launcher.replacePinned(null);
});

it("finds a late match outside the sidebar and drops stale results when the workspace changes", () => {
  const catalog = Array.from({ length: 4999 }, (_, i) => app(`dev.test.${i}`, `Tool ${i}`));
  const last = app("dev.test.last", "Zéphyr Sentinel", { kind: "workspace", id: "north" });
  contexts.value = { local: [{ id: "north", name: "Northwind" }], accounts: [], active: { workspace: "north" } };
  apps.value = [...catalog, last];
  expect(launcherGroups("").all).toHaveLength(5000);
  expect(sidebarAppSet.value.hidden).toContain(last);
  expect(launcherGroups("tool").results).toHaveLength(4999);
  for (const query of ["zephyr sentinel", "zphrsnt", "northwind"]) {
    expect(numberedTiles(launcherGroups(query))).toEqual([{ group: "results", appId: last.id, digit: 1 }]);
  }

  launcher.replacePinned([last.id]);
  expect(launcherGroups("").pinned[0]?.app).toBe(last);
  contexts.value = { local: [{ id: "south", name: "Southbay" }], accounts: [], active: { workspace: "south" } };
  const replacement = app(last.id, "Ledger", { kind: "workspace", id: "south" });
  apps.value = [...catalog, replacement];
  expect(launcherGroups("northwind").results).toEqual([]);
  expect(launcherGroups("zephyr").results).toEqual([]);
  expect(launcherGroups("southbay").results?.[0]?.app).toBe(replacement);
  apps.value = [...catalog, { ...replacement, enabled: false }];
  expect(launcherGroups("").pinned).toEqual([]);
  expect(launcherGroups("ledger").results).toEqual([]);
});

it("does not resurrect a retired app through a stale pin", () => {
  const old = app(VOICE_ISLAND_ID, "Retired");
  launcher.replacePinned([old.id]);
  apps.value = [old];
  expect(launcherApps.value).toEqual([old]);
  const replacement = app(ISLAND_ID, "Island");
  apps.value = [old, replacement];
  expect(launcherApps.value).toEqual([replacement]);
  expect(launcherGroups("retired").results).toEqual([]);
});

it("does not offer a blocked winner via a launchable legacy copy", () => {
  const personal = app("dev.test.notes", "Notes");
  const disabled = { ...app(personal.id, "Blocked", { kind: "org", id: "org" }), enabled: false };
  const blocked = { ...disabled, notices: [{ kind: "host_range", keepSlot: true, message: "Update Mini." }] };
  apps.value = [personal, blocked];
  expect(launcherApps.value).toEqual([]);
  apps.value = [personal, disabled];
  expect(launcherApps.value).toEqual([personal]);
});
