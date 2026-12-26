// @vitest-environment happy-dom
// Which palette rows lead with the accent tile, checked by rendering `ItemMark` for every kind rather than reading the source:
// the entry-point kinds do (in a row), the detail preview never does, content, other programs and the bot avatar never do.
import { describe, expect, it } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { ItemMark, LEAD_KINDS } from "./Palette";
import { systemAppIcons } from "../state/desktopBridge";
import type { PaletteItem, PaletteKind } from "../state/rank";

// A Record, so a kind added to `PaletteKind` fails the type-check here until it is decided.
const LEADS: Record<PaletteKind, boolean> = {
  launch: true, app: true, view: true, setting: true, action: true, typed: true, verb: true, agent: true,
  calc: false, quicklink: false, clipboard: false, tiling: false, sysapp: false, system: false, tab: false, bookmark: false, teampage: false,
  history: false, recent: false, chat: false, note: false, file: false, task: false, recipe: false, bot: false, web: false,
  event: false, document: false, notebook: false, capital: false, session: false, routine: false, folder: false, shared: false, thing: false, live: false,
};
const KINDS = Object.keys(LEADS) as PaletteKind[];

const mark = (kind: PaletteKind, props: { size: number; lead?: boolean }) => {
  const host = document.createElement("div");
  const it: PaletteItem = { id: `t:${kind}`, kind, title: kind, icon: "zap" } as PaletteItem;
  render(h(ItemMark, { it, ...props }), host);
  return host;
};

describe("an app's own icon", () => {
  const draw = (it: Partial<PaletteItem>) => {
    const host = document.createElement("div");
    render(h(ItemMark, { it: { id: "x", title: "x", ...it } as PaletteItem, size: 28, lead: true }), host);
    return host;
  };
  it("stands beside an app and beside one of its views, and nothing else", () => {
    for (const kind of ["app", "view"] as const) expect(draw({ kind, data: { appId: "dev.mini.notes" } }).querySelector(".mini-tile")).toBeNull();
    // A command or a page is a view row too, with an icon of its own and no app.
    expect(draw({ kind: "view", icon: "map", data: { route: "map" } }).querySelector(".lead-tile .mini-tile")).not.toBeNull();
  });
});

describe("an app of this computer", () => {
  it("shows its own picture once that has come, and the plain tile until then or when it has none", async () => {
    const host = document.createElement("div");
    const it: PaletteItem = { id: "sysapp:/a.app", kind: "sysapp", title: "A", icon: "laptop", data: { name: "A", path: "/a.app", category: "" } };
    await act(() => { render(h(ItemMark, { it, size: 24, lead: true }), host); });
    expect(host.querySelector("img")).toBeNull();
    expect(host.querySelector(".mini-tile")).not.toBeNull();
    await act(() => { systemAppIcons.value = { "/a.app": "data:image/png;base64,eA==" }; });
    expect(host.querySelector("img.pal-sysapp")?.getAttribute("src")).toBe("data:image/png;base64,eA==");
    expect(host.querySelector(".mini-tile")).toBeNull();
    await act(() => { systemAppIcons.value = { "/a.app": null }; });
    expect(host.querySelector("img")).toBeNull();
    expect(host.querySelector(".mini-tile")).not.toBeNull();
  });
});

describe("the accent tile in palette rows", () => {
  it("the table covers every kind and agrees with LEAD_KINDS", () => {
    expect([...LEAD_KINDS].sort()).toEqual(KINDS.filter((k) => LEADS[k]).sort());
  });
  for (const kind of KINDS) {
    it(`${kind}: row ${LEADS[kind] ? "carries" : "does not carry"} the lead tile; the 34px preview never does`, () => {
      expect(mark(kind, { size: 24, lead: true }).querySelector(".lead-tile") !== null).toBe(LEADS[kind]);
      expect(mark(kind, { size: 34 }).querySelector(".lead-tile")).toBeNull();
      expect(mark(kind, { size: 24 }).querySelector(".lead-tile")).toBeNull();
    });
  }
});
