// A window that can open and draw pictures, for the tests: happy-dom cannot. A picture opens by what its bytes say, unless they
// hold the word BROKEN; what is drawn is a picture of the canvas's size, and every cut is written down.
import { vi } from "vitest";
import { readHead } from "../src/core/photo";
import { jpeg, webp } from "./pictures";

export const cuts: number[][] = [];
/** `webp`: this window can write one. `weight`: how many bytes a picture has at full quality. */
export const engine = { webp: true, weight: 9000, opened: 0, most: 0 };
let open = 0;

export function fakeDraw(): void {
  Object.assign(engine, { webp: true, weight: 9000, opened: 0, most: 0 });
  cuts.length = 0; open = 0;
  vi.stubGlobal("createImageBitmap", async (blob: Blob) => {
    engine.opened++;
    engine.most = Math.max(engine.most, ++open);
    await new Promise((r) => setTimeout(r, 0));
    const bytes = new Uint8Array(await blob.arrayBuffer()), head = readHead(bytes);
    if (!head?.width || Buffer.from(bytes).includes("BROKEN")) { open--; throw new Error("cannot be decoded"); }
    return { width: head.width, height: head.height, close: () => { open--; } };
  });
  // An <img> opens no more than that here, and says so.
  vi.stubGlobal("Image", class { onload?: () => void; onerror?: () => void; naturalWidth = 0; naturalHeight = 0; #src = ""; get src() { return this.#src; } set src(v: string) { this.#src = v; const kept = v.startsWith("data:image/webp"); if (kept) this.naturalWidth = this.naturalHeight = 256; setTimeout(() => (kept ? this.onload : this.onerror)?.(), 0); } });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => ({ fillRect() {}, drawImage: (_i: unknown, ...at: number[]) => { cuts.push(at); } })) as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (this: HTMLCanvasElement, done: BlobCallback, type?: string, quality = 1) {
    const pad = Math.round(engine.weight * quality * (this.width / 256) ** 2), kind = type === "image/webp" && engine.webp ? "webp" : type === "image/jpeg" ? "jpeg" : "png";
    done(new Blob([kind === "webp" ? webp(this.width, this.height, "VP8X", pad) : kind === "jpeg" ? jpeg(this.width, this.height, pad, "") : "\x89PNG"], { type: `image/${kind}` }));
  });
}
export const undraw = (): void => { vi.restoreAllMocks(); vi.unstubAllGlobals(); };
