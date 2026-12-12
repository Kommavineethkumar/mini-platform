// @vitest-environment happy-dom
// Labs, Ask from where it asked, round thirteen: the calm mark of a permission card waiting in a tab that is not in front, on the
// tab's sidebar row and on the header of the pane that shows it when that pane is not focused. A mark, never a button.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { PaneHeader } from "./Panes";
import { EntryRow } from "./sidebar/rows";
import { apps, focusedId } from "../state/store";
import { entries, sidebarEntries } from "../state/sidebar";
import type { SbEntry } from "../state/sidebarModel";

const root = document.createElement("div");
document.body.appendChild(root);
const BROWSER = "dev.mini.browser";
const item = { id: "pane-b", appId: BROWSER, viewId: "main", slot: "pane" } as const;
const tab = (extra: Partial<SbEntry> = {}): SbEntry => ({ appId: BROWSER, id: "t1", kind: "tab", title: "Watch", url: "https://live.news.example/", ownerInstance: "pane-b", state: { active: true, badge: "asking" }, subtitle: "news.example is asking to use your camera", ...extra });

beforeEach(() => {
  apps.value = [{ id: BROWSER, enabled: true, manifest: { name: "Browser", views: [{ id: "main", title: "Browser", slots: ["pane"] }] } } as never];
});
afterEach(() => { act(() => render(null, root)); apps.value = []; sidebarEntries.value = []; focusedId.value = null; });

it("the pane header of a pane that is not focused names the site that waits; none once answered", () => {
  sidebarEntries.value = [tab()];
  act(() => render(h(PaneHeader, { item }), root));
  const mark = root.querySelector(".ph-ask")!;
  expect(mark.getAttribute("role")).toBe("img");
  expect(mark.getAttribute("aria-label")).toBe("news.example is asking to use your camera");
  expect(mark.textContent).toBe("news.example is asking to use your camera");
  expect(mark.querySelector("button")).toBeNull();
  act(() => { sidebarEntries.value = [tab({ state: { active: true }, subtitle: undefined })]; });
  expect(root.querySelector(".ph-ask")).toBeNull();
});

it("a row shows the mark and says it in its label; the badge word is never drawn", () => {
  sidebarEntries.value = [tab()];
  const e = entries.value[0]!;
  act(() => render(h(EntryRow, { node: { entry: e, children: [] }, onMenu: () => {} }), root));
  expect(root.querySelector(".sb-ask")?.getAttribute("aria-label")).toBe("news.example is asking to use your camera");
  expect(root.querySelector(".sb-r")!.getAttribute("aria-label")).toContain("news.example is asking to use your camera");
  expect(root.querySelector(".sb-meta")).toBeNull();
  // The tab in front of the focused view: its card is in view, so no mark.
  act(() => render(h(EntryRow, { node: { entry: { ...e, selected: true }, children: [] }, onMenu: () => {} }), root));
  expect(root.querySelector(".sb-ask")).toBeNull();
});

it("holds still under reduced motion, from Mini's setting or the system's", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const css = readFileSync(join(here, "../sidebar.css"), "utf8") + readFileSync(join(here, "../styles.css"), "utf8");
  expect(css).toMatch(/:root\[data-motion="reduced"\] \.sb-ask, :root\[data-motion="reduced"\] \.sb-ask-pin \{ animation: none; \}/);
  expect(css).toMatch(/prefers-reduced-motion: reduce\) \{ :root:not\(\[data-motion="full"\]\) \.sb-ask/);
  expect(css).toMatch(/:root\[data-motion="reduced"\] \.phead \.ph-ask-dot \{ animation: none; \}/);
});
