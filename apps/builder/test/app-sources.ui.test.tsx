// @vitest-environment happy-dom
// Choose what an app reads (Labs): Builder packages an app with its panel only while the switch is on, asked at that moment.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it } from "vitest";
import { sourcesPackaging } from "../src/core/app/sourcesSwitch";
import { draftOf } from "../src/core/blueprints";
import { type KvLike, Store } from "../src/core/persist";
import { App, type Host } from "../src/ui/App";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); document.getElementById("mini-overlay-root")?.remove(); });

it("follows labsSources, and knows what this Mini calls the actions", async () => {
  const settings: Record<string, unknown> = {};
  const kept = new Map<string, unknown>();
  const kv: KvLike = { get: async (k) => kept.get(k), set: async (k, v) => { kept.set(k, v); } };
  const host: Host = {
    store: new Store(kv), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {}, settings: () => settings,
    actions: [{ id: "notes.list.v1", title: "List notes", appName: "Notes", sideEffect: "none", handler: "worker" }] as never,
  };
  await act(async () => { render(h(App, { initial: draftOf("focus"), host }), root); });
  expect(sourcesPackaging().offer).toBe(false);
  settings.labsSources = true;
  expect(sourcesPackaging()).toMatchObject({ offer: true, catalog: [{ id: "notes.list.v1", title: "List notes", app: "Notes" }] });
});
