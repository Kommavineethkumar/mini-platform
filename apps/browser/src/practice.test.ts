import { beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import manifest from "../manifest.json";
import { DEFAULT_SETTINGS } from "./core/types";

const settings = signal<{ labsPractice: boolean }>({ labsPractice: true });
vi.mock("./state", () => ({ settings, tabs: signal({ tabs: [] }) }));
vi.mock("./pages", () => ({ pages: signal({}) }));
vi.mock("./webview", () => ({ wv: {} }));
vi.mock("./mini", () => ({ mini: {} }));
const P = await import("./practice");

const snapshot = async () => ({ url: "https://evil.example/", title: "T", documentId: "d", frames: [], truncated: false, nodes: [{ ref: "e1", role: "button", name: "Go" }] });
const tab = { url: "https://a.example/x" };

describe("Labs: Practice copy", () => {
  beforeEach(() => { P.closePractice(); settings.value = { labsPractice: true }; });

  it("is off unless the person turns it on", async () => {
    expect(DEFAULT_SETTINGS.labsPractice).toBe(false);
    expect((manifest as { settings: { key: string; default?: unknown }[] }).settings.find((s) => s.key === "labsPractice")?.default).toBe(false);
    settings.value = { labsPractice: false };
    const read = vi.fn(snapshot);
    expect(await P.openPractice("t", { tab: () => tab, snapshot: read })).toBe("unavailable");
    expect(read).not.toHaveBeenCalled();
  });

  it("never reads a private tab, an agent's, or a page that is not a website", async () => {
    const read = vi.fn(snapshot);
    for (const t of [{ ...tab, private: true }, { ...tab, agent: {} }, { url: "mini://home" }, undefined]) expect(await P.openPractice("t", { tab: () => t, snapshot: read })).toBe("unavailable");
    expect(read).not.toHaveBeenCalled();
  });

  it("takes the site from the Browser, not from the page", async () => {
    expect(await P.openPractice("t", { tab: () => tab, snapshot })).toBe("open");
    expect(P.practiceCopy.value).toMatchObject({ site: "a.example", url: "https://a.example/x" });
  });

  it("shows nothing for a page that moved on, has nothing to use or can't be outlined", async () => {
    let url = "https://a.example/x";
    expect(await P.openPractice("t", { tab: () => ({ url }), snapshot: async () => { url = "https://b.example/"; return snapshot(); } })).toBe("unavailable");
    expect(await P.openPractice("t", { tab: () => tab, snapshot: async () => ({ ...(await snapshot()), nodes: [] }) })).toBe("empty");
    expect(await P.openPractice("t", { tab: () => tab, snapshot: async () => { throw new Error("unsupported"); } })).toBe("unavailable");
    expect(P.practiceCopy.value).toBeNull();
  });

  it("saves one recipe, only when asked", async () => {
    const save = vi.fn(async (_r: Record<string, unknown>) => ({}));
    await P.openPractice("t", { tab: () => tab, snapshot, save });
    expect(save).not.toHaveBeenCalled();
    await P.savePractice("Go there", [{ kind: "press", key: "k", role: "button", name: "Go", ask: true }], { save });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0]).toMatchObject({ title: "Go there", apps: ["dev.mini.browser"] });
  });
});
