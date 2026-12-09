// @vitest-environment happy-dom
// A phone-width pane has no room for forward and reload in the strip: More must list them exactly then, and not otherwise.
import { afterEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { BandRight, navInMenu } from "./BrowserBand";
import { parseToolbarState } from "@mini/types/toolbar";
import { NAV_COLLAPSE_BELOW } from "./frames/FrameField";

const sent: { name: string; args: Record<string, unknown> }[] = [];
vi.mock("./bridge", async (orig) => {
  const m = await orig<typeof import("./bridge")>();
  return { ...m, frameById: (id: string) => ({ itemId: id, appId: "dev.mini.browser", win: {}, ready: true }), callFrame: vi.fn(async (_c: unknown, name: string, args: Record<string, unknown>) => { sent.push({ name, args }); return { output: { ok: true } }; }) };
});

const state = parseToolbarState({ v: 1, url: "https://example.com/", text: "example.com", security: "secure", web: true, private: false, agent: false, canBack: true, canForward: true, loading: false, tabs: 1, items: [], menu: [] })!;
const view = { itemId: "b1", appId: "dev.mini.browser", state, tier: "compact" as const, solo: false, tabChip: false };
const fit = (over: Record<string, unknown>) => ({ shown: [], overflow: [], pill: 200, forward: true, reload: true, ...over }) as never;

let root: HTMLElement;
afterEach(() => { render(null, root); root.remove(); document.querySelectorAll("#mini-overlay-root").forEach((n) => n.remove()); sent.length = 0; });

async function menuLabels(f: never): Promise<string[]> {
  root = document.createElement("div");
  document.body.append(root);
  await act(() => render(h(BandRight, { view, fit: f, hidden: false, pane: null }), root));
  await act(() => { root.querySelector<HTMLElement>('[data-testid="band-more"]')!.click(); });
  return [...document.querySelectorAll('[role="menu"][aria-label="More"] [role="menuitem"]')].map((e) => e.textContent!.trim());
}

it("lists no navigation in More while the strip has the buttons", async () => {
  expect(navInMenu(fit({}))).toEqual([]);
  const labels = await menuLabels(fit({}));
  expect(labels).not.toContain("Forward");
  expect(labels).not.toContain("Reload");
});

it("lists Forward and Reload in More when the strip hides them, and each one works", async () => {
  expect(navInMenu(fit({ forward: false, reload: false }))).toEqual(["forward", "reload"]);
  const labels = await menuLabels(fit({ forward: false, reload: false }));
  expect(labels.slice(0, 2).map((l) => l.replace(/\s.*/, ""))).toEqual(["Forward", "Reload"]);
  const items = [...document.querySelectorAll<HTMLElement>('[role="menu"][aria-label="More"] [role="menuitem"]')];
  await act(() => { items[1]!.click(); });
  expect(sent.at(-1)).toMatchObject({ name: "toolbar.item", args: { id: "reload" } });
});

it("collapses below 420px", () => { expect(NAV_COLLAPSE_BELOW).toBe(420); });
