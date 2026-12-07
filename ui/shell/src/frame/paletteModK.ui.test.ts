// @vitest-environment happy-dom
// Mod+K to a palette input (W7 item 10), timed on the overlays both window kinds mount: cold (the chunk not yet fetched,
// as when a press beats the entry's idle prefetch) and warm (the prefetch has landed). Both must open the palette.
import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { paletteOpen } from "../state/store";
import { Overlays } from "./FrameOverlays";

vi.stubGlobal("fetch", async () => new Response("[]", { status: 200, headers: { "content-type": "application/json" } })); // lists, empty
const input = () => document.querySelector('input[aria-label="Search, open or ask"]');
let host: HTMLElement | null = null;
afterEach(() => { act(() => { paletteOpen.value = false; }); if (host) render(null, host); host?.remove(); host = null; });

async function pressToInput(): Promise<number> {
  host = document.createElement("div");
  document.body.appendChild(host);
  act(() => render(h(Overlays, {}), host as HTMLElement));
  const t0 = performance.now();
  act(() => { paletteOpen.value = true; });
  await vi.waitFor(() => { expect(input()).not.toBeNull(); }, { timeout: 4000, interval: 1 });
  return performance.now() - t0;
}

describe("Mod+K", () => {
  it("opens the palette before its chunk is in (a press that beats the prefetch)", async () => {
    console.info(`[measure] cold Mod+K to palette input: ${(await pressToInput()).toFixed(1)} ms`);
  });
  it("opens it after the prefetch has landed", async () => {
    await import("./Palette"); // what main.tsx's idle prefetch leaves behind
    console.info(`[measure] warm Mod+K to palette input: ${(await pressToInput()).toFixed(1)} ms`);
  });
});
