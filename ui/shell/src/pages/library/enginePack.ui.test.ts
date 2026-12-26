// @vitest-environment happy-dom
// EUX1: the Library shows a browser engine pack as an engine pack, not as an ordinary app. Its card names the engine in plain
// words, says its download size and, when this computer cannot use it, why; its button opens Settings › Browser engine
// instead of installing it as an app. Settings' "Get from Library" (`library {appId}`) installs the pack, then goes back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { CatalogGrid, LibraryPage } from ".";
import { api, type EngineInfo } from "../../api/client";
import { enginePackView, isEnginePack, kindLabel, type RichEntry } from "./logic";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing value"); return v; };

const ID = "dev.mini.engine.chromium";
/** The bundled catalogue's entry, as the host sends it: the older top-level `engine` block, a build for each computer. */
const chromium = (o: Partial<RichEntry> = {}, engine: Record<string, unknown> = {}): RichEntry => ({
  packageId: ID, version: "0.2.0", name: "Chromium · developer preview (Chrome for Testing)", publisher: "Mini",
  description: "A Chromium browser engine for developers.", category: "browser", scopeKind: "public", availability: "available",
  installed: false, updateAvailable: false, source: "local", kind: "pack",
  manifest: { id: ID, name: "Chromium · developer preview (Chrome for Testing)", engine: {
    family: "chromium", version: "157.0.8103.38", channel: "developer",
    artifacts: { linux64: { size: 203_502_190 }, "mac-arm64": { size: 196_562_867 }, win64: { size: 210_600_182 } }, ...engine,
  } },
  ...o,
} as RichEntry);
const app = (name: string): RichEntry => ({
  packageId: `dev.test.${name.toLowerCase()}`, version: "1.0.0", name, publisher: "Test", description: `${name} does one thing`,
  category: "productivity", scopeKind: "public", availability: "available", installed: false, updateAvailable: false, source: "local",
});
/** The host's row for a catalogue pack that is not installed (EUX7). */
const row = (o: Partial<EngineInfo> & Record<string, unknown> = {}): EngineInfo => ({
  id: ID, family: "chromium", label: "Chromium", builtIn: false, installed: false, downloaded: false, available: true,
  downloadBytes: 203_502_190, features: {}, platform: "linux64", channel: "developer", ...o,
} as EngineInfo);

describe("engine pack words (logic)", () => {
  it("knows an engine pack by its engine block, old or new, and calls it one", () => {
    expect(isEnginePack(chromium())).toBe(true);
    expect(isEnginePack({ manifest: { pack: { type: "engine", engine: { family: "chromium" } } } })).toBe(true);
    expect(isEnginePack(app("Notes"))).toBe(false);
    expect(isEnginePack({ manifest: { pack: { type: "theme" } } })).toBe(false);
    expect(kindLabel(chromium())).toBe("Engine pack");
    expect(kindLabel({ kind: "pack", manifest: { pack: { type: "theme" } } })).toBe("Theme pack");
    expect(enginePackView(app("Notes"), [row()])).toBeUndefined();
  });

  it("names the engine and its size from the host's row", () => {
    expect(enginePackView(chromium(), [row()])).toEqual({ label: "Chromium · developer preview", size: "Download 194 MB" });
    expect(enginePackView(chromium(), [row({ downloaded: true })])?.size).toBe("Downloaded");
    // The host gave no size: this computer's build from the catalogue, never another computer's.
    expect(enginePackView(chromium(), [row({ downloadBytes: null as never, platform: "mac-arm64" })])?.size).toBe("Download 187 MB");
    expect(enginePackView(chromium(), [row({ downloadBytes: null as never, platform: "linux-arm64" })])?.size).toBeUndefined();
  });

  it("estimates the size from the catalogue when the host did not list the pack", () => {
    expect(enginePackView(chromium(), [])).toEqual({ label: "Chromium · developer preview", size: "Download about 200 MB" });
    expect(enginePackView(chromium(), undefined)?.size).toBe("Download about 200 MB");
  });

  it("says developer preview only when the channel or the name says so", () => {
    const stable = chromium({ name: "Chromium" }, { channel: "stable" });
    expect(enginePackView(stable, [])?.label).toBe("Chromium");
    expect(enginePackView(stable, [row({ channel: "developer" })])?.label).toBe("Chromium · developer preview");
    expect(enginePackView(chromium({ name: "Chromium preview" }, { channel: undefined }), [])?.label).toBe("Chromium · developer preview");
    // A family Mini does not know keeps the catalogue's own name, with nothing added.
    expect(enginePackView(chromium({ name: "Gecko engine" }, { family: "gecko" }), [])?.label).toBe("Gecko engine");
  });

  it("gives the host's reason when this computer cannot use the pack", () => {
    const reason = "There is no Chromium build for this computer.";
    expect(enginePackView(chromium(), [row({ available: false, reason, downloadBytes: null as never, platform: "linux-arm64" })]))
      .toEqual({ label: "Chromium · developer preview", reason });
    expect(enginePackView(chromium(), [row({ available: false, reason: "  " })])?.reason).toBeUndefined();
  });
});

let root: HTMLElement;
beforeEach(() => {
  // An installed app's icon is fetched from the host; none runs here.
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const card = (label: string) => must([...root.querySelectorAll<HTMLElement>(".lib-card")].find((c) => c.querySelector(".lib-open")?.textContent === label));
const button = (name: string) => must([...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name));

describe("the engine pack's card", () => {
  it("shows the engine's plain name, its size and Set up in place of Install", () => {
    const calls: string[] = [];
    act(() => render(h(CatalogGrid, { entries: [chromium(), app("Notes")], engines: [row()], tree: undefined,
      onOpen: () => {}, onGet: (e: RichEntry) => calls.push(`get ${e.packageId}`), onUpdate: () => {} }), root));
    const c = card("Chromium · developer preview");
    expect(must(c.querySelector("[data-engine-size]")).textContent).toBe("Browser engine · Download 194 MB");
    expect(c.querySelector("[data-engine-reason]")).toBeNull();
    expect(c.querySelector(".lib-tags")?.textContent).toContain("Engine pack");
    expect(c.textContent).not.toMatch(/\bGet\b/);
    act(() => button("Set up Chromium · developer preview in Settings › Advanced › Browser engine").click());
    expect(calls).toEqual([`get ${ID}`]);
    // An ordinary app keeps its Install.
    expect(card("Notes").querySelector('[aria-label="Install Notes"]')).not.toBeNull();
  });

  it("says plainly why this computer cannot use it", () => {
    const reason = "There is no Chromium build for this computer.";
    act(() => render(h(CatalogGrid, { entries: [chromium()], engines: [row({ available: false, reason, downloadBytes: null as never, platform: "linux-arm64" })],
      tree: undefined, onOpen: () => {}, onGet: () => {}, onUpdate: () => {} }), root));
    const c = card("Chromium · developer preview");
    expect(must(c.querySelector("[data-engine-size]")).textContent).toBe("Browser engine");
    expect(must(c.querySelector("[data-engine-reason]")).textContent).toBe(reason);
  });
});

describe("the Library with an engine pack", () => {
  const show = async (params: Record<string, unknown>, navigate = vi.fn()) => {
    await act(async () => render(h(LibraryPage, { params, navigate, openApp: vi.fn(), toast: vi.fn() }), root));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    return navigate;
  };

  it("sends Set up to Settings › Advanced › Browser engine, and installs nothing", async () => {
    vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [chromium(), app("Notes")], uncheckedUpdates: [] });
    const engines = vi.spyOn(api, "engines").mockResolvedValue([row()]);
    const install = vi.spyOn(api, "install").mockRejectedValue(new Error("No installation expected"));
    const navigate = await show({ tab: "apps" });
    expect(engines).toHaveBeenCalled();
    await vi.waitFor(() => expect(card("Chromium · developer preview").querySelector("[data-engine-size]")?.textContent).toBe("Browser engine · Download 194 MB"));
    await act(async () => button("Set up Chromium · developer preview in Settings › Advanced › Browser engine").click());
    expect(navigate).toHaveBeenCalledWith("settings", { section: "engine" });
    expect(install).not.toHaveBeenCalled();
  });

  it("sends the details sheet's button to Settings too", async () => {
    vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [chromium()], uncheckedUpdates: [] });
    vi.spyOn(api, "engines").mockResolvedValue([row()]);
    const install = vi.spyOn(api, "install").mockRejectedValue(new Error("No installation expected"));
    const navigate = await show({ tab: "apps" });
    await vi.waitFor(() => card("Chromium · developer preview"));
    await act(async () => must(card("Chromium · developer preview").querySelector<HTMLButtonElement>(".lib-open")).click());
    const sheet = must(document.querySelector<HTMLElement>('[role="dialog"]'));
    expect(sheet.textContent).toContain("Browser engine · Download 194 MB");
    await act(async () => button("Set up in Settings").click());
    expect(navigate).toHaveBeenCalledWith("settings", { section: "engine" });
    expect(install).not.toHaveBeenCalled();
  });

  it("reads no engines list when the catalogue offers no engine pack", async () => {
    vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [app("Notes")], uncheckedUpdates: [] });
    const engines = vi.spyOn(api, "engines").mockResolvedValue([]);
    await show({ tab: "apps" });
    expect(engines).not.toHaveBeenCalled();
  });

  it("opens the install of a pack Settings asked for by its id, not the settings of an app that is not there", async () => {
    vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [chromium()], uncheckedUpdates: [] });
    vi.spyOn(api, "engines").mockResolvedValue([row()]);
    const appRead = vi.spyOn(api, "app").mockRejectedValue(new Error("Not installed"));
    await show({ appId: ID });
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull());
    expect(must(document.querySelector('[role="dialog"]')).textContent).toContain("Chromium");
    expect(root.textContent).not.toContain("cannot load this app");
    expect(appRead).not.toHaveBeenCalled();
  });

  it("goes back to Settings › Advanced › Browser engine once that install is done", async () => {
    vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [chromium()], uncheckedUpdates: [] });
    vi.spyOn(api, "engines").mockResolvedValue([row()]);
    vi.spyOn(api, "app").mockRejectedValue(new Error("Not installed"));
    const install = vi.spyOn(api, "install").mockResolvedValue({ status: "installed", app: { id: ID, version: "0.2.0" } as never });
    const navigate = await show({ appId: ID });
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull());
    await act(async () => button("Continue").click());
    const confirm = must([...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent?.startsWith("Install for")));
    await act(async () => confirm.click());
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith("settings", { section: "engine" }));
    expect(install).toHaveBeenCalledTimes(1);
    expect(install.mock.calls[0]?.[0]).toMatchObject({ kind: "catalog", packageId: ID });
  });
});
