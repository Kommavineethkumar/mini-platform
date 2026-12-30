// @vitest-environment happy-dom
// A tile whose app is turned off says so, and its button opens that app's page in the Library, where it is turned on again.
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { render } from "preact";
import type { HostWidget } from "../src/client";
import type { Store } from "../src/store";
import { modal } from "../src/ui/ctx";
import { button, decl, labHost, mountLab, press, settle } from "./labKit";

vi.mock("@mini/sdk", async () => {
  const { redactWidgetOutput } = await import("@mini/types/redaction");
  return { mini: { get audience() { return {}; }, on: () => () => {}, activeInterval: () => () => {}, redactWidget: (d: unknown, p: string | undefined) => redactWidgetOutput(d, p, { surface: "dashboard" }) } };
});
beforeAll(() => { vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} }); });

const root = document.body.appendChild(document.createElement("div"));
let store: Store | undefined;
afterEach(() => { render(null, root); store?.dispose(); store = undefined; modal.value = null; });
const items = [{ id: "a", ref: { t: "app" as const, app: "dev.mini.notes", widget: "list" }, size: "m" as const }];

it("offers to turn the app on, with nothing shown before and beside what it showed", async () => {
  let on = false;
  const decls = [decl("dev.mini.notes", "list", { appName: "Notes" })];
  const host = labHost([], {
    // As the host does: an app that is off lists no widgets, and reading one says why.
    async widgets() { return { decls: on ? decls : [], source: "widgets" }; },
    async widgetRead() { return (on ? { status: "ok", data: { kind: "list", title: "Notes", items: [{ id: "1", title: "Buy milk" }] }, updatedAt: Date.now() } : { status: "off", reason: "disabled", data: null, updatedAt: null }) as HostWidget; },
  });
  store = (await mountLab(root, { host, items })).store;
  expect(root.textContent).toContain("Notes is turned off.");
  expect(button("Try again")).toBeUndefined();
  await press("Turn it on");
  expect(host.opened).toEqual([{ app: "core", view: "library", params: { appId: "dev.mini.notes", n: expect.any(Number) } }]);

  on = true; await store.refreshDecls(); await settle();
  expect(root.textContent).toContain("Buy milk");
  on = false; await store.refreshDecls(); await settle();
  expect(root.textContent).toContain("Buy milk");
  expect(root.textContent).toContain("Notes is turned off.");
  expect(button("Turn it on")).toBeDefined();
});
