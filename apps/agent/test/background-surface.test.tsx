// @vitest-environment happy-dom
// Run health: the Settings-page surface of Background AI. It is read-only (the host does not let a surface token save settings):
// the live spend line and a note on where to change things.
import { readFileSync } from "node:fs";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Controller } from "../src/ui/controller";
import { BackgroundSettingsPage } from "../src/ui/BackgroundAi";
import { SETTINGS_PAGE_NOTE } from "../src/ui/backgroundWords";

function stub(settings: Record<string, unknown>) {
  const data = new Map<string, unknown>();
  const saved: Record<string, unknown>[] = [];
  const mini = {
    context: { workspace: "test" }, settings,
    on: () => () => undefined,
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async () => ({ actions: [] }),
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
    async updateSettings(patch: Record<string, unknown>) {
      saved.push(patch);
      Object.assign(settings, patch);
      return settings;
    },
  };
  return { mini, saved };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
});

const here = (p: string) => new URL(p, import.meta.url);
type Surface = { id: string; type: string; view: string; section?: string; defaultOn?: boolean; privacy?: string; needs?: string[] };
const manifest = JSON.parse(readFileSync(here("../manifest.json"), "utf8")) as {
  version: string;
  views: { id: string; slots: string[] }[];
  surfaces: Surface[];
  capabilities: { id: string }[];
};

describe("the manifest", () => {
  it("declares Background AI as a settings-page surface with no section, needing only storage.kv", () => {
    const view = manifest.views.find((v) => v.id === "background-ai");
    expect(view?.slots).toContain("settings-page");
    const surface = manifest.surfaces.find((s) => s.id === "background-ai");
    expect(surface).toMatchObject({ id: "background-ai", type: "settings-page", view: "background-ai", defaultOn: true, privacy: "public", needs: ["storage.kv"] });
    expect(surface).not.toHaveProperty("section");
  });

  it("keeps every surface honest: needs are declared capabilities, ids are unique and few, views exist", () => {
    const caps = new Set(manifest.capabilities.map((c) => c.id));
    for (const s of manifest.surfaces) for (const n of s.needs ?? []) expect(caps.has(n.split(":")[0])).toBe(true);
    const ids = manifest.surfaces.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeLessThanOrEqual(8);
    const views = new Set(manifest.views.map((v) => v.id));
    for (const s of manifest.surfaces) expect(views.has(s.view)).toBe(true);
  });

  it("does not change the version (this release is 1.21.0)", () => {
    expect(manifest.version).toBe("1.42.0");
  });
});

describe("the page", () => {
  it("shows today's spend in a status element and the note, with nothing to press and nothing saved", async () => {
    const s = stub({});
    const c = new Controller(s.mini as never, init);
    controllers.push(c);
    await act(async () => { await c.loadBackgroundAi(); });
    await act(() => render(<BackgroundSettingsPage c={c} />, root));
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Background AI today: $0 of $0.25");
    expect(root.textContent).toContain(SETTINGS_PAGE_NOTE);
    expect(root.querySelector('[role="switch"]')).toBeNull();
    expect(root.querySelector("select, [role='combobox'], [role='listbox']")).toBeNull();
    expect([...root.querySelectorAll("button")].map((b) => b.textContent)).not.toContain("Preview a digest");
    expect(s.saved).toEqual([]);
  });

  it("renders without a spend line when the read fails", async () => {
    const c = { state: {}, subscribe: () => () => undefined, loadBackgroundAi: () => Promise.reject(new Error("boom")) } as unknown as Controller;
    await act(() => render(<BackgroundSettingsPage c={c} />, root));
    expect(root.querySelector('[role="status"]')).toBeNull();
    expect(root.textContent).toContain(SETTINGS_PAGE_NOTE);
  });
});

describe("main.tsx", () => {
  it("renders the page for the background-ai view and returns before the chat", () => {
    const src = readFileSync(here("../src/main.tsx"), "utf8");
    const at = src.indexOf('view === "background-ai"');
    expect(at).toBeGreaterThan(-1);
    const branch = src.slice(at, src.indexOf("return;", at));
    expect(branch).toContain("BackgroundSettingsPage");
    expect(at).toBeLessThan(src.indexOf("<Chat"));
  });
});
