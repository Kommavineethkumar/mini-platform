// @vitest-environment happy-dom
// A made app's tour, from Mini's side: who may be new to it, and the ways to it for whoever wants to see it (docs/design/builder-tour.md).
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ShellApp } from "../api/client";
import { AppSurfaceMenu } from "../frame/AppSurfaceMenu";
import { hasTour, maybeNewTo, showAround, TOUR_LABEL } from "./appTour";
import { noteHome } from "./builderHook";
import { emptyLayout } from "./layout";
import { apps, contexts, layout } from "./store";

vi.mock("./surfaces", () => ({ menuRows: () => [], setSurface: vi.fn(), surfaces: { value: [] }, wireSurfaces: vi.fn() }));

const made = (id: string, more: Record<string, unknown> = {}, caps = ["storage.kv"]) => ({
  id, enabled: true, scope: { kind: "user" }, tour: true,
  manifest: { id, name: "Leads", entry: { ui: "index.html" }, views: [{ id: "main", slots: ["pane"] }], capabilities: caps.map((c) => ({ id: c })) }, ...more,
}) as unknown as ShellApp;
const leads = made("com.acme.leads-a1b2c3");
const row = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent === TOUR_LABEL);
let root: HTMLElement;
const menu = (a: ShellApp, onClose = () => {}) => act(() => { render(h(AppSurfaceMenu, { a, x: 10, y: 10, onClose }), root); });

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root); localStorage.clear(); layout.value = emptyLayout(); apps.value = [leads];
  contexts.value = { local: [{ id: "local:default", name: "Personal" }], accounts: [], active: { workspace: "local:default" } } as never;
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); layout.value = emptyLayout(); apps.value = []; });

it("says that someone may be new only to an app with a tour that they did not make", () => {
  expect(maybeNewTo(leads)).toBe(true);
  // The app keeps who had it, so Mini goes on saying it.
  expect(maybeNewTo(leads)).toBe(true);
  expect(maybeNewTo(made("com.acme.plain-a1b2c3", { tour: undefined }))).toBe(false);
  noteHome(leads.id, { workspace: "local:default" });
  expect(maybeNewTo(leads)).toBe(false);
});

it("says it once of an app that keeps nothing", () => {
  const plain = made("com.acme.clock-a1b2c3", {}, []);
  expect(maybeNewTo(plain)).toBe(true);
  expect(maybeNewTo(plain)).toBe(false);
  expect(maybeNewTo(made("com.acme.other-a1b2c3", {}, []))).toBe(true);
});

it("is in the app's menu for everyone but its maker, and opens the app with it", () => {
  const onClose = vi.fn();
  menu(leads, onClose);
  act(() => { row()?.click(); });
  expect(onClose).toHaveBeenCalled();
  expect(layout.value.items.map((i) => [i.appId, typeof (i.params as { tour?: unknown } | undefined)?.tour])).toEqual([[leads.id, "number"]]);
  noteHome(leads.id, { workspace: "local:default" });
  menu({ ...leads });
  expect(row()).toBeUndefined();
  menu(made("com.acme.plain-a1b2c3", { tour: undefined }));
  expect(row()).toBeUndefined();
});

it("does nothing for an app without one", () => {
  apps.value = [made("com.acme.plain-a1b2c3", { tour: undefined })];
  expect(hasTour(apps.value[0])).toBe(false);
  showAround("com.acme.plain-a1b2c3");
  showAround("com.acme.gone-a1b2c3");
  expect(layout.value.items).toEqual([]);
});
