// @vitest-environment happy-dom
// The launcher and the lists of apps made in Builder: "add loan Projector" offers the form that says where it goes, and an app's own "Add a loan"
// row opens that form where the workspace keeps the list, and the app's own form everywhere else.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { addFront, addSheet, closeAdd, placesHere } from "../../state/addOpen";
import { placeKey, type AddPlace } from "../../state/addPlacesModel";
import { apps, contexts, paletteOpen, paletteSeed } from "../../state/store";
import { paletteSession } from "../../state/desktopBridge";
import { launcherSettings } from "../../state/launcherSettings";
import { NO_LAUNCHER_SETTINGS } from "@mini/types/launcherSettings";
import { Palette } from "../Palette";

const ID = "local.equipment";
const M = {
  id: ID, name: "Equipment", version: "1.0.0", views: [{ id: "main", title: "Equipment", slots: ["pane"] }], capabilities: [],
  actions: [{ id: "equipment.loans.add.v1", title: "Add a loan", sideEffect: "local", handler: "worker" }],
  launcher: { commands: [{ id: "add-loans", title: "Add a loan", mode: "run", action: "equipment.loans.add.v1", arguments: [{ name: "item", title: "Item", required: true }] }] },
};
const kept = vi.hoisted(() => ({ byTeam: true, ran: [] as string[] }));
vi.mock("../../state/addPlaces", async (orig) => ({ ...(await orig<typeof import("../../state/addPlaces")>()), keptByTeam: async () => kept.byTeam, readHere: async () => undefined, lookQuick: async () => undefined }));
vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, iconUrl: () => "", coreSettings: async () => ({}), actions: async () => M.actions.map((a) => ({ ...a, appId: ID, appName: "Equipment", input: { type: "object", properties: { item: { type: "string", title: "Item" } }, required: ["item"] } })), invoke: async (r: { action: string }) => { kept.ran.push(r.action); return { status: "ok", output: {} }; } } };
});

let root: HTMLElement;
const flush = async (ms = 5) => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const type = async (text: string) => { const el = document.activeElement as HTMLInputElement; el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };
const enter = async () => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); await flush(); };
const rows = () => [...root.querySelectorAll('[role="option"]')].map((o) => o.textContent ?? "");
const LOANS = { home: "team", table: { appId: ID, app: "Equipment", team: "equip1", table: "loans", one: "loan", many: "loans", title: "item", list: "", fields: [] }, all: [] } as unknown as AddPlace;

beforeEach(async () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear(); Object.assign(kept, { byTeam: true, ran: [] });
  launcherSettings.value = NO_LAUNCHER_SETTINGS; paletteSession.value = { shown: false, locked: false, seq: 0 };
  apps.value = [{ id: ID, scope: { kind: "user", id: "u" }, version: "1.0.0", enabled: true, manifest: M }] as never;
  contexts.value = { active: { account: "acc", org: "org", workspace: "ws" }, local: [], accounts: [{ id: "acc", status: "online", user: { id: "u", name: "Asha" }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "ws", name: "Studio", role: "member", projects: [] }] }] }] } as never;
  placesHere.value = { id: addFront()?.id ?? "", places: [LOANS], missed: false, kept: new Set() };
  root = document.createElement("div"); document.body.appendChild(root);
  paletteOpen.value = true; await act(async () => { render(h(Palette, {}), root); }); await flush();
});
afterEach(async () => { await act(async () => { closeAdd(); render(null, root); }); root.remove(); paletteOpen.value = false; paletteSeed.value = ""; apps.value = []; placesHere.value = null; vi.unstubAllGlobals(); });

it("offers the form for a line such as add loan Projector, with the workspace that will see it, once", async () => {
  await type("add loan Projector");
  expect(rows()[0]).toContain("Add loan: Projector"); expect(rows()[0]).toContain("In Equipment, shared with Studio");
  expect(rows().filter((r) => /add (a )?loan/i.test(r))).toHaveLength(1);
  await enter(); await vi.waitFor(() => expect(addSheet.value).toMatchObject({ app: ID, table: "loans", name: "Projector" }));
  expect(paletteOpen.value).toBe(false); expect(kept.ran).toEqual([]);
});
it("the app's own row opens that form where the workspace keeps the list", async () => {
  await type("add a loan"); placesHere.value = null; await type("a loan");
  expect(rows()[0]).toContain("Add a loan");
  await enter(); await vi.waitFor(() => expect(addSheet.value).toMatchObject({ app: ID, table: "loans" }));
});
it("and the app's own form where the list is the person's", async () => {
  kept.byTeam = false; await type("a loan"); await enter();
  expect(root.querySelector('[data-place="form"] input')).toBeTruthy(); expect(addSheet.value).toBeNull();
});
it("leaves the app's own row out for somebody who may not add there", async () => {
  await act(async () => { placesHere.value = { id: addFront()?.id ?? "", places: [], missed: false, kept: new Set([placeKey(ID, "loans")]) }; });
  await type("add a loan"); expect(rows().filter((r) => r.includes("Add a loan"))).toEqual([]);
});
