// @vitest-environment happy-dom
// Flow BRW-24, Settings › General › Links from other apps: the app each kind of link opens in once chosen with "Always use this" in the
// link chooser, and controls to clear only the corresponding saved choice.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { IntentHandler } from "@mini/types";
import { fitting, rememberedChoice } from "../../state/intents";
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
  expect(root.textContent).toContain("Mini asks which app to use");
  expect(root.querySelectorAll("button.btn").length).toBe(0);
});

it("names the app per kind of link and takes one choice back, keeping the others", () => {
  const save = mount({ "open.url:web": "dev.mini.browser/view:main", "open.url:file": "dev.mini.editor/view:main", "share.url": "x/y" });
  expect(root.textContent).toContain("Saved choice for web links: Browser.");
  expect(root.textContent).toContain("Saved choice for file links: Editor.");
  act(() => { root.querySelector<HTMLButtonElement>('[aria-label="Clear choice for web links"]')?.click(); });
  expect(save).toHaveBeenCalledWith("intents.defaults", { "open.url:file": "dev.mini.editor/view:main", "share.url": "x/y" });
});

it("is found by Settings search", () => {
  expect(searchSettings([{ value: "general", label: "General", icon: "gear" }], "links from other apps")[0]).toMatchObject({ value: "general", row: "link-apps" });
});

it("clears the typed choice without promising to turn off an eligible legacy fallback", () => {
  const specific = "dev.mini.browser/view:main";
  const fallback = "dev.mini.editor/view:main";
  const save = mount({ "open.url:web": specific, "open.url": fallback, "share.url": "x/y" });
  const clearWeb = [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label")?.endsWith("web links"));
  expect(clearWeb).toBeDefined();
  const label = clearWeb?.getAttribute("aria-label");
  act(() => clearWeb?.click());
  const retained = { "open.url": fallback, "share.url": "x/y" };
  expect(save).toHaveBeenCalledExactlyOnceWith("intents.defaults", retained);
  const candidates: IntentHandler[] = [
    { id: specific, intent: "open.url", appId: "dev.mini.browser", appName: "Browser", title: "Browser", kind: "view", schemes: ["https"], icon: "globe" },
    { id: fallback, intent: "open.url", appId: "dev.mini.editor", appName: "Editor", title: "Editor", kind: "view", schemes: ["https"], icon: "file" },
  ];
  const link = { url: "https://fixture.invalid/" };
  expect(rememberedChoice(retained, "open.url", link, fitting(candidates, link))?.id).toBe(fallback);
  expect(label).toBe("Clear choice for web links");
  expect(root.textContent).toContain("Mini may still use the fallback after you clear a web, mail, or file choice.");
});

it("clears the legacy fallback without clearing a choice for a kind of link", () => {
  const specific = "dev.mini.browser/view:main";
  const save = mount({ "open.url:web": specific, "open.url": "dev.mini.editor/view:main" });
  expect(root.textContent).toContain("Fallback choice for links: Editor.");
  act(() => root.querySelector<HTMLButtonElement>('[aria-label="Clear fallback choice for links"]')?.click());
  expect(save).toHaveBeenCalledExactlyOnceWith("intents.defaults", { "open.url:web": specific });
});
