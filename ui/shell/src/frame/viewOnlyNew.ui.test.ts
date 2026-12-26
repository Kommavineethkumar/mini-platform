// @vitest-environment happy-dom
// "New note" and "New task" are offered only where the person may write what Notes and Board show there.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ContextsTree } from "@mini/types";
import type { ShellApp } from "../api/client";
import { appCollabMode, setAppCollabMode } from "../state/collabScope";
import { resetOpenAppsForTest, wireOpenApps } from "../state/openApps";
import { apps, contexts, focusedId, layout, winW } from "../state/store";
import { splitAddChoices } from "../state/splitAdd";
import { strip } from "../state/topbarActions";
import { AppSurfaceMenu } from "./AppSurfaceMenu";

vi.mock("../state/surfaces", () => ({ menuRows: () => [], setSurface: vi.fn(), surfaces: { value: [] }, wireSurfaces: vi.fn() }));

const shipped = (dir: string): ShellApp => { const manifest = JSON.parse(readFileSync(join(__dirname, "../../../../apps", dir, "manifest.json"), "utf8")); return { id: manifest.id, enabled: true, scope: { kind: "user" }, manifest } as unknown as ShellApp; };
const NOTES = shipped("notes"), BOARD = shipped("teamboard"), CANVAS = shipped("canvas");
const place = (role: string) => {
  contexts.value = {
    local: [{ id: "home", name: "Home" }],
    accounts: [{ id: "acc", portalUrl: "https://portal.example", user: { id: "u1", email: "asha@example.com", name: "Asha" }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "ws", name: "Studio", role, projects: [] }] }] }],
    active: { account: "acc", org: "org", workspace: "ws" },
  } as unknown as ContextsTree;
};
let root: HTMLElement;
const offers = (a: ShellApp, label: string) => {
  act(() => { render(h(AppSurfaceMenu, { a, x: 10, y: 10, onClose: () => {} }), root); });
  const found = [...document.querySelectorAll('[role="menuitem"]')].some((b) => b.textContent === label);
  act(() => { render(null, root); });
  return found;
};
const top = () => (strip.value ? [...strip.value.model.visible, ...strip.value.model.more].map((a) => a.title) : []);

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  winW.value = 1600; apps.value = [NOTES, BOARD, CANVAS];
  layout.value = { mode: 1, items: [NOTES, BOARD, CANVAS].map((a) => ({ id: `v:${a.id}`, appId: a.id, viewId: a.manifest.views[0]?.id ?? "main", slot: "pane" })) } as never;
  focusedId.value = `v:${NOTES.id}`;
  wireOpenApps();
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); resetOpenAppsForTest(); apps.value = []; layout.value = { mode: 1, items: [] }; focusedId.value = null; contexts.value = null; appCollabMode.value = {}; });

it("offers both to a member", () => {
  place("member");
  expect(offers(NOTES, "New note")).toBe(true);
  expect(offers(BOARD, "New task")).toBe(true);
  expect(top()).toContain("New note");
  expect(splitAddChoices().map((c) => c.kind)).toContain("note");
});

it("offers neither to somebody who may only look, and still a canvas board of their own", () => {
  place("viewer");
  expect(offers(NOTES, "New note")).toBe(false);
  expect(offers(BOARD, "New task")).toBe(false);
  expect(offers(CANVAS, "New board")).toBe(true);
  expect(top()).not.toContain("New note");
  // What only looks stays, and so does the person's own order in the customise list.
  expect(top().length).toBeGreaterThan(0);
  expect(strip.value?.model.all.map((a) => a.title)).toContain("New note");
  expect(splitAddChoices().map((c) => c.kind)).not.toContain("note");
});

it("offers a note again in the person's own copy of Notes", () => {
  place("viewer");
  setAppCollabMode(NOTES.id, "personal");
  expect(offers(NOTES, "New note")).toBe(true);
  expect(top()).toContain("New note");
  expect(offers(BOARD, "New task")).toBe(false);
});
