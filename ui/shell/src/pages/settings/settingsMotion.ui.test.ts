// @vitest-environment happy-dom
// The motion of Settings: what a press changed is followed by the eye, and what changes by itself, or while the person types, is simply there.
import { Fragment, h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, invalidateCoreSettingsCache } from "../../api/client";
import { setDensity } from "../../state/appearance";
import { must } from "../../testSupport";
import { Licences } from "./About";
import { SettingsPage } from "./index";
import { LongList } from "./LongList";
import { Room, Setting } from "./SettingsUi";

const proto = HTMLElement.prototype as unknown as { animate?: unknown };
type Played = { el: HTMLElement; frames: Keyframe[] };
let root: HTMLElement, played: Played[];
const draw = (what: unknown) => act(() => { render(what as never, root); });
const press = () => act(() => { root.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
const moved = (sel: string) => played.filter((p) => p.el.matches(sel)).length;
const level = (l: "full" | "reduced" | "off") => {
  const html = document.documentElement;
  if (l === "full") html.removeAttribute("data-motion"); else html.setAttribute("data-motion", "reduced");
  html.toggleAttribute("data-motion-off", l === "off");
};

beforeEach(() => {
  played = [];
  proto.animate = function (this: HTMLElement, frames: Keyframe[]) { played.push({ el: this, frames }); return { cancel() {}, finish() {} }; };
  let y = 0;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => { y += 4; return { left: 0, top: y % 600, right: 100, bottom: (y % 600) + 40, width: 100, height: 40, x: 0, y: y % 600, toJSON: () => ({}) } as DOMRect; });
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } })));
  localStorage.clear();
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); level("full"); delete proto.animate; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const row = (sub: string) => h(Setting, { title: "Show notifications", sub });
/** The press that opened a page came before the page was drawn; this one comes a moment after. */
const later = () => { const at = performance.now(); vi.spyOn(performance, "now").mockReturnValue(at + 5_000); };

it("the words under a setting come up in place when a press changed them, and can be read from the first frame", () => {
  draw(row("Off: nothing shows outside Mini."));
  later(); press();
  draw(row("On: requests reach you outside Mini."));
  expect(moved(".su")).toBe(1);
  expect(Number(must(played[0]).frames[0]?.opacity)).toBeGreaterThan(0.3);
  expect(root.querySelector(".su")?.textContent).toBe("On: requests reach you outside Mini.");
});

it("words that change by themselves, only count, or were read as the page opened are simply there", () => {
  press();
  draw(row("Looking…"));
  draw(row("Version 2 is ready."));
  later(); press();
  draw(row("Version 3 is ready."));
  expect(moved(".su")).toBe(0);
});

it("a part that a press shows arrives and what is under it makes room; reduced only fades, and off plays nothing", () => {
  const card = (on: boolean) => h("div", null, h(Room, { shows: on ? "form" : "" }, on && h("p", { class: "part" }, "The form")), h("p", { class: "under" }, "Under it"));
  draw(card(false)); press(); draw(card(true));
  expect(moved(".part")).toBe(1);
  expect(moved(".under")).toBe(1);
  level("off"); played = [];
  draw(card(false)); draw(card(true));
  expect(played).toEqual([]);
  level("reduced");
  draw(card(false)); draw(card(true));
  expect(moved(".part")).toBe(1);
  expect(JSON.stringify(played.map((p) => p.frames))).not.toContain("translate");
});

it("a row added to a long list settles in, and the list itself stays", () => {
  const ids = ["a", "b", "c"];
  const list = (rows: string[]) => h(LongList<string>, { rows, idOf: (r) => r, words: (r) => r, noun: ["workspace", "workspaces"], children: (r) => h("div", { class: `set-row ${r}` }, r) });
  draw(list(ids)); press(); draw(list([...ids, "new"]));
  expect(moved(".new")).toBe(1);
  expect(moved(".set-long-rows")).toBe(0);
});

it("a package in the licences opens as a fold does", () => {
  draw(h(Licences, { data: { components: [{ kind: "npm", name: "alpha", version: "1", declaredLicense: "MIT" }, { kind: "npm", name: "beta", version: "1", declaredLicense: "MIT" }], texts: {}, notBundled: [] } }));
  act(() => { must(root.querySelector<HTMLElement>(".lic-hit")).click(); });
  expect(moved(".lic-row > :not(.lic-hit)")).toBe(1);
  expect(played.some((p) => p.el.dataset.name === "beta")).toBe(true);
});

const page = async (section: string) => { await act(async () => { render(h(Fragment, null, h(SettingsPage, { params: { section }, navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() } as never)), root); }); };
const field = () => must(root.querySelector<HTMLInputElement>('.set-search input'));
const type = (v: string) => act(() => { field().value = v; field().dispatchEvent(new InputEvent("input", { bubbles: true })); });
const core = (kept: Record<string, unknown> = {}) => {
  vi.spyOn(api, "coreSettings").mockImplementation(async () => structuredClone(kept));
  vi.spyOn(api, "saveCoreSettings").mockImplementation(async (s) => { Object.assign(kept, s); invalidateCoreSettingsCache(); return {} as never; });
};

it("the first letter brings the results in, the next ones move nothing, and the section list comes back", async () => {
  core(); await page("appearance"); played = [];
  type("t"); expect(moved(".set-hits")).toBe(1);
  played = []; type("te"); expect(played).toEqual([]);
  type(""); expect(moved(".mini-subnav-items")).toBe(1);
});

it("a narrow Settings settles the list and the section it opens, once each", async () => {
  core(); await page("appearance"); played = [];
  // With no stylesheet the back bar is drawn, as it is in a narrow Settings.
  act(() => { must(root.querySelector<HTMLElement>(".set-back")).click(); });
  expect(moved("nav")).toBe(1);
  played = [];
  act(() => { [...root.querySelectorAll<HTMLElement>(".set-layout > nav button.row")].find((b) => b.textContent?.includes("About"))?.click(); });
  expect(moved(".set-pane")).toBe(1);
  expect(moved(".set-section")).toBe(0);
});

it("only the dot of a setting changed here pops in", async () => {
  core(); setDensity("compact");
  await page("appearance");
  const dot = (id: string) => root.querySelector<HTMLElement>(`[data-setting="${id}"] .set-changed`);
  await vi.waitFor(() => expect(dot("density")).not.toBeNull());
  expect(dot("density")?.dataset.now).toBeUndefined();
  await act(async () => { setDensity("comfortable"); });
  await vi.waitFor(() => expect(dot("density")).toBeNull());
  await act(async () => { setDensity("compact"); });
  await vi.waitFor(() => expect(dot("density")?.dataset.now).toBe(""));
  setDensity("comfortable");
});
