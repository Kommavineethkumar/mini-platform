// @vitest-environment happy-dom
// How many loads one live-refresh flush causes (wave 2, Task 7). Each flush is one `mini:portal.invalidate` window event
// naming the scopes that changed; a resource reloads only when it declared one of them (or declared nothing at all).
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { flushReloads, useResource } from "./kitx";
import type { LiveScope } from "./live";

describe("flushReloads", () => {
  it("reloads an undeclared resource on every flush", () => {
    expect(flushReloads({ scopes: ["tasks"] }, undefined)).toBe(true);
  });
  it("reloads a declared resource only when the flush names one of its scopes", () => {
    expect(flushReloads({ scopes: ["tasks"] }, ["tasks"])).toBe(true);
    expect(flushReloads({ scopes: ["snapshots", "tasks"] }, ["catalog", "tasks"])).toBe(true);
    expect(flushReloads({ scopes: ["tasks"] }, ["catalog"])).toBe(false);
    expect(flushReloads({ scopes: ["tasks"] }, [])).toBe(false);
  });
  it("treats a flush without a scope list as a change to everything", () => {
    expect(flushReloads(undefined, ["catalog"])).toBe(true);
    expect(flushReloads({}, ["catalog"])).toBe(true);
  });
});

describe("one flush, counted", () => {
  const root = document.createElement("div");
  afterEach(() => { render(null, root); });

  // Home's resources with the scopes it declares (sections/Home.tsx), plus one that declares nothing.
  const shape: Record<string, LiveScope[] | undefined> = {
    tasks: ["tasks"],
    blocked: ["tasks"],
    snapshots: ["snapshots"],
    policy: ["policy"],
    skills: ["policy"],
    template: ["catalog"],
    catalog: ["catalog"],
    announcements: ["tree"],
    accessNotices: ["members", "tree"],
    federation: ["tree"],
    undeclared: undefined,
  };

  async function mount() {
    const loads: Record<string, number> = Object.fromEntries(Object.keys(shape).map((k) => [k, 0]));
    function Screen() {
      for (const [name, live] of Object.entries(shape)) {
        useResource(async () => { loads[name]++; return name; }, [], false, live);
      }
      return null;
    }
    await act(async () => { render(h(Screen, {}), root); });
    for (const k of Object.keys(loads)) loads[k] = 0;
    return loads;
  }

  const flush = (scopes: LiveScope[]) => act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { account: "acct_1", orgId: "org_1", scopes } })); });

  it("a task change reloads the task resources once each and the undeclared one, nothing else", async () => {
    const loads = await mount();
    await flush(["tasks"]);
    expect(loads).toEqual({ tasks: 1, blocked: 1, snapshots: 0, policy: 0, skills: 0, template: 0, catalog: 0, announcements: 0, accessNotices: 0, federation: 0, undeclared: 1 });
  });

  it("a flush naming two scopes loads a resource that declared both only once", async () => {
    const loads = await mount();
    await flush(["members", "tree"]);
    expect(loads.accessNotices).toBe(1);
    expect(loads.announcements).toBe(1);
    expect(loads.federation).toBe(1);
    expect(loads.tasks).toBe(0);
  });

  it("a resync (every scope) reloads every resource exactly once", async () => {
    const loads = await mount();
    await flush(["tasks", "snapshots", "members", "catalog", "tree", "policy"]);
    expect(Object.values(loads)).toEqual(Object.keys(shape).map(() => 1));
  });
});
