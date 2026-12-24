// @vitest-environment happy-dom
// "New chat" in the Agent shows none of its rows, so the chat that was open is no longer marked in the sidebar.
import { afterEach, expect, it } from "vitest";
import { apps, focusedId, layout } from "./store";
import { entries, sidebarEntries } from "./sidebar";
import type { SbEntry } from "./sidebarModel";
import { parseAppMessage } from "./bridgeMsg";
import { viewForgot, viewSaid } from "./viewRows";

const AGENT = "dev.mini.agent";
const row = (active: boolean) => ({ appId: AGENT, id: "c1", kind: "chat", title: "Ledger", state: { active, agent: false, unread: false } }) as SbEntry;
afterEach(() => { viewForgot("a"); sidebarEntries.value = []; layout.value = { mode: 1, items: [] }; });

it("takes the mark off a chat once its view shows a new one", () => {
  apps.value = [{ id: AGENT, version: "1.0.0", enabled: true, manifest: { name: "Agent", views: [{ id: "main", slots: ["pane"] }], capabilities: [], actions: [] } }] as never;
  layout.value = { mode: 1, items: [{ id: "a", appId: AGENT, viewId: "main", slot: "pane" }] };
  focusedId.value = "a";
  sidebarEntries.value = [row(true)];
  viewSaid("a", "c1");
  expect(entries.value[0]?.selected).toBe(true);
  viewSaid("a", null);
  expect(entries.value[0]?.selected).toBeUndefined();
  sidebarEntries.value = [row(false)];
  expect(entries.value[0]?.selected).toBeUndefined();
});

it("hears a view say that it shows none of its rows", () => {
  const from = {}, say = (id: unknown) => parseAppMessage({ source: from, origin: "null", data: { mini: 1, type: "sidebar.shows", id } } as never, from);
  expect(say("c1")).toEqual({ type: "sidebar.shows", id: "c1" });
  expect(say(null)).toEqual({ type: "sidebar.shows", id: null });
  expect(say(7)).toBeNull();
  expect(say(undefined)).toBeNull();
});
