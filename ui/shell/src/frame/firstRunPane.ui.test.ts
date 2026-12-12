// @vitest-environment happy-dom
// The first-run choice stands in for the empty pane. The two used to be drawn on top of each other: two headings, two
// rows of buttons, and the pane's own buttons still reachable behind the choice.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Panes } from "./Panes";
import { apps, firstRunChoice, firstRunShown, layout, recents, winW } from "../state/store";
import { emptyLayout } from "../state/layout";
import { layoutMode } from "../state/layoutModeModel";

vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null, FrameLayer: () => null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})), iconUrl: () => "" } };
});

const app = (id: string, name: string, category: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, category, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  winW.value = 1400; layoutMode.value = "shell";
  apps.value = [app("dev.mini.agent", "Agent", "agent"), app("dev.mini.notes", "Notes", "productivity")];
  layout.value = emptyLayout();
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); firstRunChoice.value = false; recents.value = []; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("an empty workspace shows the empty pane", () => {
  firstRunChoice.value = false;
  act(() => render(h(Panes, {}), root));
  expect(firstRunShown.value).toBe(false);
  expect(root.querySelectorAll(".slot-empty").length).toBe(1);
});

it("the first-run choice replaces the empty pane instead of sitting on top of it", () => {
  firstRunChoice.value = true;
  act(() => render(h(Panes, {}), root));
  expect(firstRunShown.value).toBe(true);
  expect(root.querySelectorAll(".slot-empty").length).toBe(0);
  act(() => { firstRunChoice.value = false; });
  expect(root.querySelectorAll(".slot-empty").length).toBe(1);
});

it("is not shown when there is nothing to offer, so the empty pane stays", () => {
  apps.value = [app("dev.mini.notes", "Notes", "productivity")];
  firstRunChoice.value = true;
  act(() => render(h(Panes, {}), root));
  expect(firstRunShown.value).toBe(false);
  expect(root.querySelectorAll(".slot-empty").length).toBe(1);
});

it("the empty pane offers recently closed views by name, and only those still installed", () => {
  recents.value = [{ appId: "dev.mini.gone", viewId: "main" }, { appId: "dev.mini.notes", viewId: "main" }];
  act(() => render(h(Panes, {}), root));
  const group = root.querySelector(".slot-recents");
  expect(group?.getAttribute("aria-label")).toBe("Recently closed");
  expect([...group?.querySelectorAll("button") ?? []].map((b) => b.textContent)).toEqual(["Notes"]);
});

it("the empty pane shows no recents group when nothing was closed", () => {
  act(() => render(h(Panes, {}), root));
  expect(root.querySelector(".slot-recents")).toBeNull();
});

it("two closed views of one app read apart, by the view's own title", () => {
  const notes = app("dev.mini.notes", "Notes", "productivity") as unknown as { manifest: { views: unknown[] } };
  notes.manifest.views = [{ id: "main", title: "Notes", slots: ["pane"] }, { id: "archive", title: "Archive", slots: ["pane"] }];
  apps.value = [app("dev.mini.agent", "Agent", "agent"), notes as never];
  recents.value = [{ appId: "dev.mini.notes", viewId: "archive" }, { appId: "dev.mini.notes", viewId: "main" }];
  act(() => render(h(Panes, {}), root));
  expect([...root.querySelectorAll(".slot-recents button")].map((b) => b.textContent)).toEqual(["Notes · Archive", "Notes"]);
});

it("a view the app no longer has is not offered back", () => {
  recents.value = [{ appId: "dev.mini.notes", viewId: "removed" }];
  act(() => render(h(Panes, {}), root));
  expect(root.querySelector(".slot-recents")).toBeNull();
});

it("core pages come back by their title, and a page that no longer exists does not", () => {
  recents.value = [{ appId: "core", viewId: "no-such-page" }, { appId: "core", viewId: "settings" }];
  act(() => render(h(Panes, {}), root));
  expect([...root.querySelectorAll(".slot-recents button")].map((b) => b.textContent)).toEqual(["Settings"]);
});

it("a recent brings its view back into the pane", () => {
  recents.value = [{ appId: "dev.mini.notes", viewId: "main" }];
  act(() => render(h(Panes, {}), root));
  act(() => { root.querySelector<HTMLButtonElement>(".slot-recents button")?.click(); });
  expect(layout.value.items.map((i) => i.appId)).toEqual(["dev.mini.notes"]);
});
