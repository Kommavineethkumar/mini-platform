// @vitest-environment happy-dom
// Theme backdrop (Labs, `labs.backdrop`, off by default): setup draws the theme's moving background behind its card only
// with the switch on; the backdrop follows the chosen pack, or an organisation's installed pack before one is chosen; and
// the Background editor in Settings opens on a pack with its live preview.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { OnboardingPage } from "../onboarding";
import { looksFor, setupBackdrop } from "../onboarding/Backdrop";
import { themePackPref } from "../../state/themePack";
import { PROGRESS_KEY } from "../onboarding/logic";
import { labBackdrop } from "../../state/labSignals";
import { BUILTIN_PACKS, parseThemePack, type ThemePack } from "../../state/themePack";
import { BackdropEditor } from "../settings/BackdropEditor";

let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  try { localStorage.removeItem(PROGRESS_KEY); } catch { /* none */ }
  vi.stubGlobal("WebSocket", class { close() {} });
  vi.spyOn(api, "contexts").mockResolvedValue({ local: [{ id: "local:ws_1", name: "My Workspace" }], accounts: [], active: { workspace: "local:ws_1" } } as never);
  vi.spyOn(api, "apps").mockResolvedValue([]);
  vi.spyOn(api, "catalog").mockResolvedValue([]);
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
});
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; labBackdrop.value = false; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const open = async () => { await act(() => { render(h(OnboardingPage, { toast: vi.fn(), navigate: vi.fn(), openApp: vi.fn(), params: {} } as never), root); }); };

describe("setup's backdrop", () => {
  it("is not drawn while the lab is off", async () => {
    await open();
    expect(document.body.textContent).toContain("Welcome to Mini");
    expect(document.querySelector(".theme-backdrop")).toBeNull();
    expect(document.querySelector("[data-onb-looks]")).toBeNull();
    expect(document.querySelector(".onb-wrap.has-backdrop")).toBeNull();
  });

  it("is drawn behind the card with the lab on, hidden from assistive tech and out of the pointer's way", async () => {
    labBackdrop.value = true;
    await open();
    const c = document.querySelector<HTMLDivElement>('.theme-backdrop[data-backdrop="setup"]');
    expect(c?.querySelector("canvas")).toBeTruthy();
    expect(c).toBeTruthy();
    expect(c?.getAttribute("aria-hidden")).toBe("true");
    expect(c?.style.pointerEvents).toBe("none");
    expect(document.querySelector(".onb-wrap.has-backdrop .onb-card")).toBeTruthy();
    expect(document.body.textContent).toContain("Welcome to Mini");
  });
});

describe("which theme setup draws", () => {
  const page = { ground: "#fafafb", ink: "#111216", accent: "#007aff" };
  const night = BUILTIN_PACKS.find((p) => p.id === "night") as ThemePack;
  const orgFile = { kind: "pack", theme: { id: "acme", name: "Acme", backdrop: { particles: "embers", colors: { light: { glow: "#d4733f" } } }, tokens: { light: { ground: "#fff8f2", raised: "#ffffff", ink: "#1d1410", muted: "#5b4a40", faint: "#76655a" }, dark: { ground: "#120c09", raised: "#1d1511", ink: "#f6ece6", muted: "#c8b6aa", faint: "#9a887c" } } } };
  const r = parseThemePack(orgFile);
  const acme = r.ok ? r.pack : null;

  it("draws the chosen pack in its own colours, with the person's accent", () => {
    const s = setupBackdrop(night, [], "light", page);
    expect(s.ground).toBe(night.light.ground);
    expect(s.glowColor).toBe("#007aff");
    expect(s.light).toBe("top-left");
  });

  it("draws an organisation's installed pack before a pack is chosen, in that pack's colours", () => {
    expect(acme).toBeTruthy();
    const s = setupBackdrop(null, [acme as ThemePack], "light", page);
    expect(s).toMatchObject({ particles: "embers", flow: "rise", ground: "#fff8f2", glowColor: "#d4733f" });
  });

  it("draws Mini's own colours with no pack", () => {
    expect(setupBackdrop(null, [], "dark", { ground: "#0c0c0e", ink: "#f5f5f7", accent: "#0a84ff" })).toMatchObject({ particles: "dust", ground: "#0c0c0e", glowColor: "#0a84ff" });
  });
});

describe("the Background editor", () => {
  it("opens on a pack with a live preview and every control named", async () => {
    const night = BUILTIN_PACKS.find((p) => p.id === "night") as ThemePack;
    await act(() => { render(h(BackdropEditor, { pack: night, onClose: vi.fn(), onSaved: vi.fn() }), root); });
    expect(document.querySelector('[data-backdrop-editor] .theme-backdrop[data-backdrop="preview"] canvas')).toBeTruthy();
    for (const name of ["How many", "Speed", "Light", "Shadow", "Grain"]) expect(document.querySelector(`input[type="range"][aria-label="${name}"]`)).toBeTruthy();
    expect([...document.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Save as your copy")).toBe(true);
    const unnamed = [...document.querySelectorAll("button")].filter((b) => !(b.getAttribute("aria-label") || b.textContent?.trim()));
    expect(unnamed.length).toBe(0);
  });
});

describe("your look, on setup's first screen", () => {
  afterEach(() => { themePackPref.value = null; });
  it("lists Mini first, then every theme, as one radio group", () => {
    const looks = looksFor(BUILTIN_PACKS, "light", { ground: "#fafafb", ink: "#111216", accent: "#007aff" });
    expect(looks[0]).toMatchObject({ id: null, name: "Mini", accent: "#007aff" });
    expect(looks.slice(1).map((l) => l.id)).toEqual(BUILTIN_PACKS.map((p) => p.id));
  });

  it("shows only with the lab on, and choosing a swatch changes the theme there and then", async () => {
    labBackdrop.value = true;
    await open();
    const group = document.querySelector('[data-onb-looks] [role="radiogroup"]');
    expect(group?.getAttribute("aria-label")).toBe("Your look");
    const radios = [...document.querySelectorAll<HTMLButtonElement>('[data-onb-looks] [role="radio"]')];
    expect(radios.length).toBeGreaterThan(1);
    expect(radios[0]?.getAttribute("aria-checked")).toBe("true");
    const night = radios.find((r) => r.getAttribute("aria-label") === "Night");
    await act(() => { night?.click(); });
    expect(themePackPref.value).toBe("night");
    expect(document.querySelector('[data-onb-looks] [aria-label="Night"]')?.getAttribute("aria-checked")).toBe("true");
    await act(() => { group?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })); });
    expect(themePackPref.value).not.toBe("night");
  });
});
