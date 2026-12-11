// @vitest-environment happy-dom
// Flow BRW-24, Settings › General › Links from other apps: the app each kind of link opens in once chosen with "Always use this" in the
// link chooser, and "Ask every time" to take that choice back.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps } from "../../state/store";
import { searchSettings } from "./search";
import { LinkApps } from "./LinkApps";

const app = (id: string, name: string) => ({ id, enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name, entry: { ui: "index.html" }, views: [] } });
let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); apps.value = [app("dev.mini.browser", "Browser"), app("dev.mini.editor", "Editor")] as never; });
afterEach(() => { render(null, root); root.remove(); apps.value = []; });

const mount = (defaults: unknown) => {
  const save = vi.fn(async () => {});
  const get = <T,>(key: string, fallback: T): T => (key === "intents.defaults" ? (defaults as T) : fallback);
  act(() => render(h(LinkApps, { get, save }), root));
  return save;
};

it("says Mini asks when nothing was chosen", () => {
  mount({});
  expect(root.textContent).toContain("Links from other apps");
  expect(root.textContent).toContain("Mini asks which");
  expect(root.querySelectorAll("button.btn").length).toBe(0);
});

it("names the app per kind of link and takes one choice back, keeping the others", () => {
  const save = mount({ "open.url:web": "dev.mini.browser/view:main", "open.url:file": "dev.mini.editor/view:main", "share.url": "x/y" });
  expect(root.textContent).toContain("Web links open in Browser.");
  expect(root.textContent).toContain("File links open in Editor.");
  act(() => { root.querySelector<HTMLButtonElement>('[aria-label="Ask every time for web links"]')?.click(); });
  expect(save).toHaveBeenCalledWith("intents.defaults", { "open.url:file": "dev.mini.editor/view:main", "share.url": "x/y" });
});

it("is found by Settings search", () => {
  expect(searchSettings([{ value: "general", label: "General", icon: "gear" }], "links from other apps")[0]).toMatchObject({ value: "general", row: "link-apps" });
});
