// @vitest-environment happy-dom
// Sharing a room (frame/sidebar/roomShare.ts): the arrangement goes to Share…, and nothing the room held goes with it.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ViewItem } from "../../state/layout";
import { __resetRoomsForTests, leaveRoom, renameRoomTo, saveAsRoom } from "../../state/roomsStore";
import { shareDialog } from "../../state/sharedLayouts";
import { sidebarEntries } from "../../state/sidebar";
import { apps, contexts, layout, winW } from "../../state/store";
import { canMakeTeamRoom, canShareRoom, shareRoom } from "./roomShare";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };

const v = (id: string, appId: string, params?: unknown): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...(params ? { params } : {}) });
const app = (id: string) => ({ id, enabled: true, manifest: { name: id, views: [{ id: "main", title: id, slots: ["pane"] }] } }) as never;
const portal = { active: { account: "acc", org: "org", workspace: "ws" }, accounts: [{ id: "acc", user: { id: "me", name: "Asha", email: "a@example.com" }, orgs: [{ id: "org", name: "Org", workspaces: [] }] }], local: [] } as never;

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear(); sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app("browser"), app("agent")];
  __resetRoomsForTests("");
  shareDialog.value = null;
  layout.value = { mode: 2, items: [v("b", "browser", { url: "https://secret.example/plan" }), v("a", "agent")] };
  sidebarEntries.value = [{ appId: "browser", id: "t1", kind: "tab", title: "Secret plan", url: "https://secret.example/plan", state: { active: true } }];
});
afterEach(() => { __resetRoomsForTests(""); sidebarEntries.value = []; apps.value = []; contexts.value = null; shareDialog.value = null; vi.useRealTimers(); });

it("opens Share… with the room's panes and its own name, and none of its content", () => {
  contexts.value = portal;
  const r = must(saveAsRoom({ name: "Research" }));
  leaveRoom();
  renameRoomTo(r.id, "Reading");
  expect(shareRoom(r.id)).toBe(true);
  const d = must(shareDialog.value);
  expect(d.mode).toBe("person");
  expect(d.bundle.name).toBe("Reading");
  expect(d.bundle.parts.arrangement?.panes?.map((p) => p.appId)).toEqual(["browser", "agent"]);
  expect(JSON.stringify(d.bundle)).not.toMatch(/secret|t1/i);
});

it("is not offered with no Portal, and only a manager may publish", () => {
  const r = must(saveAsRoom({ name: "Research" }));
  expect(canShareRoom()).toBe(false);
  expect(shareRoom(r.id)).toBe(false);
  expect(shareDialog.value).toBeNull();
  contexts.value = portal;
  expect(canShareRoom()).toBe(true);
  expect(canMakeTeamRoom()).toBe(false);
});
