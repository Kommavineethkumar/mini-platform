// @vitest-environment happy-dom
// The Themes gallery: tabs that move with the arrow keys, a name that never changes, Use through `choosePack`, the Settings button, and
// the contrast of the desk's own colours read from the stylesheet. Each preview is stubbed: a real one is a whole page in an iframe.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { blendOver, contrastRatio, parseColor, type Rgb } from "@mini/kit";
import { choosePack } from "../../state/packLayout";
import { closeView, layout, openCore, themePref } from "../../state/store";
import { BUILTIN_PACKS, installedPacks, themePackPref } from "../../state/themePack";
import { PACK_STRENGTH_LS, packStrength, setPackStrength } from "../../state/packStrength";
import { lookPref, setGlassSupported } from "../../state/glass";
import { ThemePackSetting } from "../settings/ThemePacks";
import { ThemesPage } from "./index";

vi.mock("./FramePreview", () => ({
  useWindowSize: () => ({ w: 1280, h: 800 }),
  FramePreview: (p: { packId: string; offset: number; onPick?: () => void }) =>
    h("div", { "data-preview": p.packId, "data-offset": String(p.offset), onClick: p.onPick }),
}));
vi.mock("../../state/packLayout", async (orig) => ({ ...(await orig<typeof import("../../state/packLayout")>()), choosePack: vi.fn(() => true) }));
vi.mock("../../state/store", async (orig) => ({ ...(await orig<typeof import("../../state/store")>()), openCore: vi.fn(), closeView: vi.fn() }));

// A lookup that must find something: the test fails on the missing element, not on a later null.
function must<T>(v: T | null | undefined, what = "element"): T {
  if (v === null || v === undefined) throw new Error(`no ${what}`);
  return v;
}

let root: HTMLDivElement;
const toast = vi.fn();
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  themePackPref.value = null;
  localStorage.clear(); packStrength.value = "medium";
  vi.mocked(choosePack).mockReset().mockImplementation((id) => { themePackPref.value = id; return true; });
  vi.mocked(openCore).mockClear();
  toast.mockClear();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

const page = () => act(() => render(h(ThemesPage, { navigate: vi.fn(), openApp: vi.fn(), toast }), root));
const tabs = () => [...root.querySelectorAll<HTMLButtonElement>('[role="tablist"][aria-label="Themes"] [role="tab"]')];
const names = () => tabs().map((t) => t.textContent);
const selected = () => tabs().find((t) => t.getAttribute("aria-selected") === "true");
const useButton = () => must(root.querySelector<HTMLButtonElement>(".th-use"), "Use button");
const key = (k: string, extra: KeyboardEventInit = {}) => act(() => {
  (document.activeElement ?? must(selected(), "selected tab")).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...extra }));
});
const focusSelected = () => act(() => must(selected(), "selected tab").focus());

describe("the list", () => {
  it("starts with Mini, then the packs that ship with Mini", () => {
    page();
    expect(names()).toEqual(["Mini", ...BUILTIN_PACKS.map((p) => p.name)]);
    expect(names()).toHaveLength(11);
  });

  it("opens on the pack in use", () => {
    themePackPref.value = "night";
    page();
    expect(selected()?.textContent).toBe("Night");
    expect(root.querySelector("#themes-panel")?.getAttribute("aria-labelledby")).toBe(selected()?.id);
  });

  it("mounts the middle window and its neighbours, never more than three", () => {
    themePackPref.value = "spine";
    page();
    const offsets = [...root.querySelectorAll("[data-preview]")].map((e) => e.getAttribute("data-offset"));
    expect(offsets).toEqual(["-1", "0", "1"]);
    focusSelected();
    key("End");
    expect([...root.querySelectorAll("[data-preview]")].map((e) => e.getAttribute("data-offset"))).toEqual(["-1", "0"]);
  });
});

describe("the tabs", () => {
  it("moves with Right and Left, and wraps at both ends", () => {
    page();
    focusSelected();
    key("ArrowRight");
    expect(selected()?.textContent).toBe(names()[1]);
    key("ArrowLeft");
    expect(selected()?.textContent).toBe("Mini");
    key("ArrowLeft");
    expect(selected()?.textContent).toBe(names().at(-1));
    key("ArrowRight");
    expect(selected()?.textContent).toBe("Mini");
  });

  it("goes to the first and the last with Home and End", () => {
    page();
    focusSelected();
    key("End");
    expect(selected()?.textContent).toBe(names().at(-1));
    key("Home");
    expect(selected()?.textContent).toBe("Mini");
  });

  it("has exactly one tab in the Tab order, the selected one, and focus follows it", () => {
    page();
    focusSelected();
    for (const k of ["ArrowRight", "ArrowRight", "End", "Home", "ArrowLeft"]) {
      key(k);
      const stops = tabs().filter((t) => t.tabIndex === 0);
      expect(stops).toHaveLength(1);
      expect(stops[0]).toBe(selected());
      expect(document.activeElement).toBe(selected());
    }
  });

  it("keeps aria-selected on one tab and points the panel at it", () => {
    page();
    focusSelected();
    key("ArrowRight");
    expect(tabs().filter((t) => t.getAttribute("aria-selected") === "true")).toHaveLength(1);
    expect(root.querySelector("#themes-panel")?.getAttribute("aria-labelledby")).toBe(selected()?.id);
    expect(tabs().every((t) => t.getAttribute("aria-controls") === "themes-panel")).toBe(true);
  });

  it("selects a neighbour on a click and nothing on a click on the middle window", () => {
    themePackPref.value = "spine";
    page();
    const before = selected()?.textContent;
    act(() => (root.querySelector('[data-offset="0"]') as HTMLElement).click());
    expect(selected()?.textContent).toBe(before);
    act(() => (root.querySelector('[data-offset="1"]') as HTMLElement).click());
    expect(selected()?.textContent).not.toBe(before);
  });

  it.each(["a", "Enter", "ArrowDown", "ArrowUp", "Escape", "Tab", " "])("does nothing for %j", (k) => {
    page();
    focusSelected();
    const before = selected()?.id;
    key(k);
    expect(selected()?.id).toBe(before);
    expect(choosePack).not.toHaveBeenCalled();
  });

  it("does nothing for an arrow with a modifier", () => {
    page();
    focusSelected();
    key("ArrowRight", { altKey: true });
    expect(selected()?.textContent).toBe("Mini");
  });
});

describe("in use", () => {
  it("keeps a tab's name the same when its pack becomes the one in use, and says it by description", () => {
    page();
    focusSelected();
    key("End");
    const tab = must(selected(), "selected tab");
    const name = tab.textContent;
    expect(tab.hasAttribute("aria-label")).toBe(false);
    expect(tab.hasAttribute("aria-describedby")).toBe(false);
    act(() => useButton().click());
    const same = must(tabs().find((t) => t.id === tab.id), "same tab");
    expect(same.textContent).toBe(name);
    expect(same.hasAttribute("aria-label")).toBe(false);
    const described = root.querySelector(`#${same.getAttribute("aria-describedby")}`);
    expect(described?.textContent).toBe("In use");
    expect(tabs().filter((t) => t.hasAttribute("data-used"))).toHaveLength(1);
  });

  it("calls choosePack with the pack's id, and with null for Mini", () => {
    page();
    focusSelected();
    key("ArrowRight");
    const second = must(BUILTIN_PACKS[0], "first pack");
    expect(useButton().textContent).toBe(`Use ${second.name}`);
    act(() => useButton().click());
    expect(choosePack).toHaveBeenLastCalledWith(second.id, expect.anything());
    key("Home");
    act(() => useButton().click());
    expect(choosePack).toHaveBeenLastCalledWith(null, expect.anything());
    expect(choosePack).toHaveBeenCalledTimes(2);
  });

  it("moves focus to the selected tab before Use is disabled", () => {
    page();
    focusSelected();
    key("ArrowRight");
    act(() => useButton().focus());
    act(() => useButton().click());
    expect(useButton().disabled).toBe(true);
    expect(useButton().textContent).toBe("In use");
    expect(document.activeElement).toBe(selected());
  });

  it("does not call choosePack from a disabled Use", () => {
    themePackPref.value = "night";
    page();
    expect(useButton().disabled).toBe(true);
    act(() => useButton().click());
    expect(choosePack).not.toHaveBeenCalled();
  });
});

// The desk covers the whole window: the keyboard stays on it while it is open.
describe("the keyboard on the desk", () => {
  const stops = () => [...root.querySelectorAll<HTMLButtonElement>('.th-desk button:not([disabled]):not([tabindex="-1"])')];
  const press = (k: string, extra: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...extra });
    act(() => { (document.activeElement ?? document.body).dispatchEvent(e); });
    return e;
  };
  let under: HTMLButtonElement;
  beforeEach(() => {
    under = document.createElement("button");
    under.textContent = "Under the desk";
    document.body.insertBefore(under, root);
    vi.mocked(closeView).mockClear();
  });
  afterEach(() => under.remove());

  it("takes focus on the selected tab when it opens and gives it back when it closes", () => {
    under.focus();
    page();
    expect(document.activeElement).toBe(selected());
    act(() => render(null, root));
    expect(document.activeElement).toBe(under);
  });

  it("brings focus back when it lands on something under the desk", () => {
    page();
    act(() => under.focus());
    expect(document.activeElement).toBe(selected());
  });

  it("leaves focus alone in a layer above the desk", () => {
    page();
    const layer = document.createElement("div");
    layer.setAttribute("role", "dialog");
    const inside = document.createElement("button");
    layer.appendChild(inside);
    document.body.appendChild(layer);
    act(() => inside.focus());
    expect(document.activeElement).toBe(inside);
    expect(press("Escape").defaultPrevented).toBe(false);
    expect(closeView).not.toHaveBeenCalled();
    layer.remove();
  });

  it("offers light, dark and following the system, and marks the one that was chosen", () => {
    themePref.value = "system";
    page();
    const seg = () => [...must(root.querySelector('[aria-label="Light, dark or system"]')).querySelectorAll<HTMLButtonElement>("button")];
    const on = () => seg().filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.textContent);
    expect(on()).toEqual(["System"]);
    act(() => must(seg()[1]).click());
    expect([themePref.value, on()]).toEqual(["dark", ["Dark"]]);
    act(() => must(seg()[2]).click());
    expect([themePref.value, on()]).toEqual(["system", ["System"]]);
  });

  it("wraps Tab from the last control to the first and back", () => {
    themePackPref.value = "night";
    page();
    const all = stops();
    expect(all.map((b) => b.textContent)).toEqual(["Light", "Dark", "System", "Low", "Medium", "High", "Done", "Night"]);
    act(() => must(all[all.length - 1]).focus());
    expect(press("Tab").defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(all[0]);
    expect(press("Tab", { shiftKey: true }).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(all[all.length - 1]);
    act(() => must(all[1]).focus());
    expect(press("Tab").defaultPrevented).toBe(false);
  });

  it("closes on Escape, from a control and from the page itself", () => {
    const item = { id: "v-themes", appId: "core", viewId: "themes" };
    const before = layout.value;
    layout.value = { ...before, items: [...before.items, item as (typeof before.items)[number]] };
    page();
    expect(press("Escape").defaultPrevented).toBe(true);
    expect(closeView).toHaveBeenCalledWith("v-themes");
    act(() => (document.activeElement as HTMLElement).blur());
    press("Escape");
    expect(closeView).toHaveBeenCalledTimes(2);
    layout.value = before;
  });
});

describe("the Settings row", () => {
  it("has a button that opens the gallery", () => {
    act(() => render(h(ThemePackSetting, null), root));
    const open = must([...root.querySelectorAll("button")].find((b) => b.textContent === "Open the gallery"), "gallery button");
    act(() => open.click());
    expect(openCore).toHaveBeenCalledWith("themes");
  });
});

describe("the desk's contrast", () => {
  const css = readFileSync("src/pages/themes/themes.css", "utf8") // vitest runs from ui/shell;
  const block = (selector: RegExp) => must(selector.exec(css), "rule")[1] ?? "";
  const tokens = (body: string): Record<string, string> => Object.fromEntries([...body.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1], (m[2] ?? "").trim()]));
  const light = tokens(block(/\.th-desk \{([^}]*)\}/));
  const dark = { ...light, ...tokens(block(/:root\.dark \.th-desk \{([^}]*)\}/)) };
  const rgba = (v: string) => {
    const p = parseColor(v);
    if (!p) throw new Error(`${v} is not a colour`);
    return p;
  };
  const over = (top: string, bottom: string): Rgb => { const t = rgba(top); return t.alpha === 1 ? t.rgb : blendOver(t.rgb, t.alpha, rgba(bottom).rgb); };
  const ratio = (fg: string, bg: string, ground: string) => contrastRatio(over(fg, ground), over(bg, ground));

  it.each([["light", light], ["dark", dark]] as const)("passes in %s", (_, t) => {
    const tok = (name: string) => must(t[name], `--${name}`);
    const desk = tok("desk");
    expect(ratio(tok("ink-2"), desk, desk)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(tok("ink"), tok("chip"), desk)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(tok("on-btn"), tok("btn"), desk)).toBeGreaterThanOrEqual(4.5);
    // The dot and the focus ring are ink on the desk.
    expect(ratio(tok("ink"), desk, desk)).toBeGreaterThanOrEqual(3);
  });
});

describe("the desk over the window", () => {
  it("is not held inside its pane, which keeps its layout to itself", () => {
    const pane = /^\.pane \{[^}]*\bcontain:\s*([^;}]+)/m.exec(readFileSync("src/styles.css", "utf8"))?.[1] ?? "";
    const own = /^\.pane:has\(\.th-desk\) \{[^}]*\bcontain:\s*([^;}]+)/m.exec(readFileSync("src/pages/themes/themes.css", "utf8"))?.[1] ?? pane;
    // Each of these makes a pane the containing block of a fixed box in it.
    expect(own).not.toMatch(/layout|paint|strict|content/);
  });
});

describe("the header beside macOS's window buttons", () => {
  const css = readFileSync("src/pages/themes/themes.css", "utf8");
  const macos = readFileSync("../../crates/mini-desktop/src/macos.rs", "utf8");
  const px = (m: RegExpExecArray | null, what: string) => Number(must(m, what)[1]);

  it("puts the title on the buttons' centre line and after their room", () => {
    const centre = px(/pub const LIGHTS_CENTRE_Y: f64 = ([\d.]+);/.exec(macos), "LIGHTS_CENTRE_Y");
    // The header centres its children, so its height is twice the line the window buttons are centred on.
    expect(px(/\.shell\.traffic \.th-top \{ height: (\d+)px; \}/.exec(css), "the header's height under the buttons")).toBe(2 * centre);
    expect(css).toContain(".shell.traffic .th-top { padding-left: calc(var(--traffic-w) + var(--sp-3)); }");
    // The windows keep their place: the row still starts where the taller, unshared header ends.
    expect(px(/\.th-row \{ position: absolute; top: (\d+)px;/.exec(css), "the row's top")).toBe(px(/\.th-top \{[^}]*height: (\d+)px;/.exec(css), "the header's height"));
  });
});

describe("Strength", () => {
  const group = () => must(root.querySelector<HTMLFieldSetElement>('fieldset[aria-label="Strength"]'), "Strength group");
  const choices = () => [...group().querySelectorAll<HTMLButtonElement>("button")];
  const pressed = () => choices().filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.textContent);
  const press = (name: string) => act(() => must(choices().find((b) => b.textContent === name), name).click());
  beforeEach(() => { themePackPref.value = "night"; }); // the group is for a theme in use; Mini's own look has nothing to tint

  it("sits in the header as Low, Medium and High, with Medium chosen by default", () => {
    page();
    expect(choices().map((b) => b.textContent)).toEqual(["Low", "Medium", "High"]);
    expect(pressed()).toEqual(["Medium"]);
    expect(group().closest(".th-top")).not.toBeNull();
  });

  it("pressing High or Low chooses it, saves it for this device, and Medium takes the saved choice away", () => {
    page();
    press("High");
    expect(packStrength.value).toBe("high");
    expect(pressed()).toEqual(["High"]);
    expect(localStorage.getItem(PACK_STRENGTH_LS)).toBe('"high"');
    press("Low");
    expect(localStorage.getItem(PACK_STRENGTH_LS)).toBe('"low"');
    press("Medium");
    expect(localStorage.getItem(PACK_STRENGTH_LS)).toBeNull();
    expect(pressed()).toEqual(["Medium"]);
  });

  it("does not move the chosen theme, and Use still works", () => {
    page();
    press("High");
    expect(themePackPref.value).toBe("night");
    focusSelected(); key("ArrowRight");
    act(() => useButton().click());
    expect(themePackPref.value).not.toBe("night");
    expect(themePackPref.value).not.toBeNull();
  });

  it("is not shown for Mini's own look, and the saved choice waits for the next theme", () => {
    setPackStrength("high");
    themePackPref.value = null;
    page();
    expect(root.querySelector('fieldset[aria-label="Strength"]')).toBeNull();
    expect(packStrength.value).toBe("high");
    expect(localStorage.getItem(PACK_STRENGTH_LS)).toBe('"high"');
  });

  it("shows the choice made elsewhere, such as the command bar", () => {
    page();
    act(() => setPackStrength("low"));
    expect(pressed()).toEqual(["Low"]);
  });

  it("stays usable under Liquid Glass for a solid theme", () => {
    setGlassSupported(true); lookPref.value = "liquid";
    themePackPref.value = "night";
    page();
    expect(group().disabled).toBe(false);
    expect(root.querySelector("#th-strength-why")).toBeNull();
    act(() => { lookPref.value = "classic"; });
  });

  it("is dimmed with a plain reason under Liquid Glass for a theme that leaves its surfaces to the glass, and back in classic", () => {
    const night = must(BUILTIN_PACKS.find((p) => p.id === "night"));
    installedPacks.value = [{ ...night, id: "glassy", name: "Glassy", material: "any" }];
    try {
      setGlassSupported(true); lookPref.value = "liquid";
      themePackPref.value = "glassy";
      page();
      expect(group().disabled).toBe(true);
      expect(root.querySelector("#th-strength-why")?.textContent).toBe("Liquid Glass draws its own colour under this theme.");
      expect(group().getAttribute("aria-describedby")).toBe("th-strength-why");
      act(() => { lookPref.value = "classic"; });
      expect(group().disabled).toBe(false);
      expect(root.querySelector("#th-strength-why")).toBeNull();
    } finally { installedPacks.value = []; lookPref.value = "classic"; }
  });
});
