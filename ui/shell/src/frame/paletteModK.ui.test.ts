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

// Cold, the wait is vitest compiling the palette and all it imports, not Mini opening it: long enough for that on a busy machine.
const COLD_MS = 15000;
async function pressToInput(): Promise<number> {
  host = document.createElement("div");
  document.body.appendChild(host);
  act(() => render(h(Overlays, {}), host as HTMLElement));
  const t0 = performance.now();
  act(() => { paletteOpen.value = true; });
  await vi.waitFor(() => { expect(input()).not.toBeNull(); }, { timeout: COLD_MS, interval: 1 });
  return performance.now() - t0;
}

describe("Mod+K", () => {
  it("opens the palette before its chunk is in (a press that beats the prefetch)", async () => {
    console.info(`[measure] cold Mod+K to palette input: ${(await pressToInput()).toFixed(1)} ms`);
  }, COLD_MS + 5000);
  it("opens it after the prefetch has landed", async () => {
    await import("./Palette"); // what main.tsx's idle prefetch leaves behind
    console.info(`[measure] warm Mod+K to palette input: ${(await pressToInput()).toFixed(1)} ms`);
  });
});
