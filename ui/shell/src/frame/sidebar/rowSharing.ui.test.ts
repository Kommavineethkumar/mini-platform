// @vitest-environment happy-dom
// Presenting indicator: a sidebar row whose page shares the screen draws the share glyph where its site icon goes, names it for a
// screen reader, and keeps it whatever the Row details are set to. It is a mark, not a control.
import { afterEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { EntryRow } from "./rows";
import { DEFAULT_ROW_SHOW } from "../../state/rowFacts";
import { rowShow } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => ({ done: true })) }));

const root = document.createElement("div");
document.body.appendChild(root);
const tab = (state: SbEntry["state"] = {}): SbEntry => ({ appId: "dev.mini.browser", id: "t1", kind: "tab", title: "Standup", url: "https://meet.example/room", state });
const draw = (e: SbEntry) => act(() => render(h(EntryRow, { node: { entry: e, children: [] }, onMenu: () => {} }), root));
const mark = () => root.querySelector<HTMLElement>(".sb-fw .sb-share");

afterEach(() => { act(() => render(null, root)); rowShow.value = DEFAULT_ROW_SHOW; });

it("draws the share glyph in place of the site icon, named for a screen reader", () => {
  draw(tab({ sharing: true }));
  expect(mark()?.getAttribute("aria-label")).toBe("Sharing your screen");
  expect(root.querySelector(".sb-fw > svg")).toBeNull();
  expect(root.querySelector(".sb-r")?.getAttribute("aria-label")).toContain("sharing your screen");
});

it("draws nothing extra for a row that does not share", () => {
  draw(tab({ audible: true }));
  expect(mark()).toBeNull();
  expect(root.querySelector(".sb-r")?.getAttribute("aria-label") ?? "").not.toContain("sharing");
});

it("keeps the glyph when every Row detail is switched off", () => {
  rowShow.value = Object.fromEntries(Object.keys(DEFAULT_ROW_SHOW).map((k) => [k, false])) as typeof DEFAULT_ROW_SHOW;
  draw(tab({ sharing: true }));
  expect(mark()).not.toBeNull();
});

it("takes the glyph away when the page stops", () => {
  draw(tab({ sharing: true }));
  draw(tab({}));
  expect(mark()).toBeNull();
});
