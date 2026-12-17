// @vitest-environment happy-dom
// A pack preview (state/packPreview.ts): the page loaded as `?preview=<id>` inside the gallery's iframe. It draws the pack on its
// own root and writes nothing: the same origin shares the person's localStorage, so a single setItem would change their choice.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import pearl from "../themes/pearl/theme.json";
import { BUILTIN_PACKS, PACK_STYLE_ID, parseThemePack, type ThemePack } from "./themePack";
import { NO_PACK_PREVIEW, PREVIEW_STYLE_ID, applyPreview, previewPackId, previewStrength, watchPreviewMode, watchPreviewStrength } from "./packPreview";
import { PACK_STRENGTH_LS, strengthenPack } from "./packStrength";

const pick = (id: string): ThemePack => {
  const found = BUILTIN_PACKS.find((p) => p.id === id);
  if (!found) throw new Error(`no built-in pack ${id}`);
  return found;
};
const night = pick("night");
const tint = pick("tint");

describe("previewPackId", () => {
  it("reads a valid pack id from ?preview= and nothing else", () => {
    expect(previewPackId("?preview=night")).toBe("night");
    expect(previewPackId("?mode=dark&preview=tint")).toBe("tint");
    for (const bad of ["", "?preview=", "?preview=Night", "?preview=a", "?preview=../x", "?preview=night%20x", "?preview=1night", "?other=night"]) {
      expect(previewPackId(bad), bad).toBeNull();
    }
  });
});

describe("applyPreview", () => {
  let setItem: ReturnType<typeof vi.spyOn>;
  beforeEach(() => { setItem = vi.spyOn(Storage.prototype, "setItem"); });
  afterEach(() => { vi.restoreAllMocks(); for (const n of document.head.querySelectorAll(`#${PREVIEW_STYLE_ID}`)) n.remove(); });

  it("puts the pack's frame, id, colours and mode on a detached root, and writes no storage", () => {
    const root = document.createElement("html");
    applyPreview(night, "dark", root);
    expect(root.getAttribute("data-frame")).toBe(night.frame);
    expect(root.getAttribute("data-theme-pack")).toBe("night");
    expect(root.classList.contains("dark")).toBe(true);
    const css = document.getElementById(PREVIEW_STYLE_ID)?.textContent ?? "";
    expect(css).toContain(`[data-theme-pack="night"]`);
    expect(css).toContain(`--ink:${night.dark.ink}`);
    applyPreview(night, "light", root);
    expect(root.classList.contains("dark")).toBe(false);
    expect(root.style.colorScheme).toBe("light");
    expect(setItem).not.toHaveBeenCalled();
  });

  it("leaves the page's own pack style alone and keeps one style of its own", () => {
    const own = document.createElement("style");
    own.id = PACK_STYLE_ID;
    own.textContent = "/* the person's pack */";
    document.head.appendChild(own);
    const root = document.createElement("html");
    applyPreview(night, "light", root);
    applyPreview(tint, "light", root);
    expect(own.textContent).toBe("/* the person's pack */");
    expect(document.querySelectorAll(`#${PREVIEW_STYLE_ID}`).length).toBe(1);
    expect(root.getAttribute("data-theme-pack")).toBe("tint");
    own.remove();
  });

  it("takes off the options the previous pack set when the next one has none", () => {
    const root = document.createElement("html");
    const withOptions = BUILTIN_PACKS.find((p) => Object.keys(p.options).length > 0);
    if (!withOptions) throw new Error("no built-in pack carries options");
    applyPreview(withOptions, "light", root);
    const marked = [...root.getAttributeNames()].filter((a) => a.startsWith("data-fo-"));
    applyPreview(night, "light", root);
    for (const a of marked) if (!root.getAttributeNames().includes(a)) expect(root.hasAttribute(a)).toBe(false);
  });
});

describe("the preview of no pack", () => {
  afterEach(() => { for (const n of document.head.querySelectorAll(`#${PREVIEW_STYLE_ID}`)) n.remove(); });

  it("is the id `classic`, a valid preview id that no built-in pack uses", () => {
    expect(previewPackId(`?preview=${NO_PACK_PREVIEW}`)).toBe(NO_PACK_PREVIEW);
    expect(BUILTIN_PACKS.some((p) => p.id === NO_PACK_PREVIEW)).toBe(false);
  });

  it("takes data-look off when a format 2 pack with a mark is followed by no pack", () => {
    const theme = { ...JSON.parse(JSON.stringify(pearl.theme)), id: "marky", name: "marky", format: 2, scales: { radii: { field: 34 } }, components: { check: { rest: { shape: "circle" } } } };
    const r = parseThemePack({ kind: "pack", theme });
    if (!r.ok) throw new Error(r.errors.join("; "));
    const root = document.createElement("html");
    applyPreview(r.pack, "light", root);
    expect(root.getAttribute("data-look")).toBe("check-circle");
    applyPreview(null, "light", root);
    expect(root.hasAttribute("data-look")).toBe(false);
  });

  it("takes the previous pack's marks and rules off and keeps only the mode", () => {
    const root = document.createElement("html");
    applyPreview(night, "light", root);
    applyPreview(null, "dark", root);
    for (const a of ["data-theme-pack", "data-frame", "data-pack-working", "data-pack-narrow"]) expect(root.hasAttribute(a), a).toBe(false);
    expect(root.getAttributeNames().filter((a) => a.startsWith("data-fo-"))).toEqual([]);
    expect(document.getElementById(PREVIEW_STYLE_ID)?.textContent ?? "").toBe("");
    expect(root.classList.contains("dark")).toBe(true);
    expect(root.style.colorScheme).toBe("dark");
  });
});

describe("watchPreviewMode", () => {
  const post = (win: Window, init: MessageEventInit) => win.dispatchEvent(new MessageEvent("message", init));
  it("applies a mode sent by the parent from the same origin, and ignores a foreign origin, a foreign source or a wrong shape", () => {
    const modes: string[] = [];
    const stop = watchPreviewMode(window, (m) => modes.push(m));
    const parent = window.parent;
    post(window, { data: { type: "mini-preview-mode", mode: "dark" }, origin: "https://evil.example", source: parent });
    post(window, { data: { type: "mini-preview-mode", mode: "dark" }, origin: window.location.origin, source: null });
    post(window, { data: { type: "mini-preview-mode", mode: "sepia" }, origin: window.location.origin, source: parent });
    post(window, { data: { type: "other", mode: "dark" }, origin: window.location.origin, source: parent });
    post(window, { data: null, origin: window.location.origin, source: parent });
    expect(modes).toEqual([]);
    post(window, { data: { type: "mini-preview-mode", mode: "dark" }, origin: window.location.origin, source: parent });
    expect(modes).toEqual(["dark"]);
    stop();
    post(window, { data: { type: "mini-preview-mode", mode: "light" }, origin: window.location.origin, source: parent });
    expect(modes).toEqual(["dark"]);
  });
});

describe("previewStrength", () => {
  it("reads low or high from ?strength= and anything else is medium", () => {
    expect(previewStrength("?preview=tint&strength=low")).toBe("low");
    expect(previewStrength("?strength=high&mode=dark")).toBe("high");
    for (const bad of ["", "?strength=", "?strength=medium", "?strength=HIGH", "?strength=1.4", "?strength=low%20x", "?other=high"]) {
      expect(previewStrength(bad), bad).toBe("medium");
    }
  });
  it("never reads the person's saved strength", () => {
    const get = vi.spyOn(Storage.prototype, "getItem");
    previewStrength("?strength=low");
    expect(get).not.toHaveBeenCalledWith(PACK_STRENGTH_LS);
    vi.restoreAllMocks();
  });
});

describe("watchPreviewStrength", () => {
  const post = (win: Window, init: MessageEventInit) => win.dispatchEvent(new MessageEvent("message", init));
  it("applies a strength sent by the parent from the same origin, and ignores a foreign origin, a foreign source or a wrong shape", () => {
    const got: string[] = [];
    const stop = watchPreviewStrength(window, (v) => got.push(v));
    const parent = window.parent;
    post(window, { data: { type: "mini-preview-strength", strength: "high" }, origin: "https://evil.example", source: parent });
    post(window, { data: { type: "mini-preview-strength", strength: "high" }, origin: window.location.origin, source: null });
    post(window, { data: { type: "mini-preview-strength", strength: "1.4" }, origin: window.location.origin, source: parent });
    post(window, { data: { type: "mini-preview-strength", strength: "#fff" }, origin: window.location.origin, source: parent });
    post(window, { data: { type: "mini-preview-mode", strength: "low" }, origin: window.location.origin, source: parent });
    post(window, { data: null, origin: window.location.origin, source: parent });
    expect(got).toEqual([]);
    post(window, { data: { type: "mini-preview-strength", strength: "low" }, origin: window.location.origin, source: parent });
    post(window, { data: { type: "mini-preview-strength", strength: "medium" }, origin: window.location.origin, source: parent });
    expect(got).toEqual(["low", "medium"]);
    stop();
    post(window, { data: { type: "mini-preview-strength", strength: "high" }, origin: window.location.origin, source: parent });
    expect(got).toEqual(["low", "medium"]);
  });
});

describe("a strengthened pack in a preview", () => {
  afterEach(() => { for (const n of document.head.querySelectorAll(`#${PREVIEW_STYLE_ID}`)) n.remove(); });
  it("draws the rescaled surfaces and writes no storage", () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const root = document.createElement("html");
    applyPreview(strengthenPack(tint, "low"), "light", root);
    const low = document.getElementById(PREVIEW_STYLE_ID)?.textContent ?? "";
    applyPreview(tint, "light", root);
    const medium = document.getElementById(PREVIEW_STYLE_ID)?.textContent ?? "";
    expect(low).toContain(`--ink:${tint.light.ink}`);
    expect(low).not.toBe(medium);
    expect(setItem).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});

describe("the preview page", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("mounts a pack's chrome and writes no storage and makes no request", async () => {
    // localStorage and sessionStorage share the prototype: one spy sees both.
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const removeItem = vi.spyOn(Storage.prototype, "removeItem");
    vi.resetModules();
    (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL("http://localhost/?preview=night&mode=dark");
    const fetched = vi.fn(async () => { throw new Error("a preview makes no request"); });
    vi.stubGlobal("fetch", fetched);
    const root = document.createElement("div");
    document.body.appendChild(root);
    const { mountPreview } = await import("../preview/PackPreview");
    mountPreview("night", root);
    await new Promise((r) => setTimeout(r, 30));
    expect(root.querySelector(".shell")).not.toBeNull();
    expect(root.hasAttribute("inert") || root.querySelector("[inert]") !== null).toBe(true);
    expect(document.documentElement.getAttribute("data-theme-pack")).toBe("night");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
    expect(fetched).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    // A fresh import of the whole shell's chrome, after resetModules, can take longer than the default 5 s on a loaded machine.
  }, 30_000);
});
