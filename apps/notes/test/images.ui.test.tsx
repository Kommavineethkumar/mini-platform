// @vitest-environment happy-dom
// Images in a note: a pasted or dropped image is kept with the note and drawn in the preview; one over the cap, or not an
// image, is refused in plain words; the exports carry the image or say they could not.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { MAX_IMAGE_BYTES } from "../src/images";

const NOTE = { id: "n_1", text: "# Trip\nfirst line", title: "Trip", pinned: false, kind: "note", createdAt: Date.UTC(2026, 0, 2), updatedAt: Date.UTC(2026, 0, 3) };
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), remove: vi.fn(),
  revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(), trash: vi.fn(async () => [] as unknown[]), importFiles: vi.fn(),
}));
const imageMocks = vi.hoisted(() => ({ add: vi.fn(), get: vi.fn() }));
const sdk = vi.hoisted(() => ({ toast: vi.fn(async () => {}), toastError: vi.fn(), params: { noteId: "n_1", mode: "split" } as Record<string, string> }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("../src/ui/imageApi", () => ({ imageApi: imageMocks }));
vi.mock("../src/ui/folderApi", () => ({ folderApi: { list: vi.fn(async () => []) } }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { get params() { return sdk.params; }, slot: "pane" },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: sdk.toast, toastError: sdk.toastError, openView: vi.fn() },
  },
}));
import { App } from "../src/App";
import { forgetShownImages, prepareImage } from "../src/ui/NoteImages";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
afterEach(() => { render(null, host); vi.clearAllMocks(); vi.restoreAllMocks(); forgetShownImages(); sdk.params = { noteId: "n_1", mode: "split" }; });
const tick = async (n = 8) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
async function mount(notes: unknown[] = [NOTE]) {
  apiMocks.list.mockResolvedValue(notes);
  apiMocks.update.mockImplementation(async (id: string, patch: { text?: string }) => ({ ...NOTE, id, ...patch, updatedAt: NOTE.updatedAt + 1 }));
  await act(async () => { render(<App />, host); });
  await tick();
}
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("missing"); return x; };
const textarea = () => must(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note text"]'));
const preview = () => must(host.querySelector<HTMLElement>(".preview"));
const press = async (el: HTMLElement) => { await act(async () => { el.click(); }); await tick(); };
const menuRow = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="More"] [role="menuitem"]')].find((b) => b.querySelector(".t")?.firstChild?.textContent === name);

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const bytes = (head: number[], size: number) => { const b = new Uint8Array(size).fill(7); b.set(head); return b; };
const png = (name = "shot.png", size = 400) => new File([bytes(PNG, size)], name, { type: "image/png" });
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");

/** The person pasted (or dropped) these files into the text. Answers whether the editor took the event for itself. */
async function give(type: "paste" | "drop", files: File[], text?: string) {
  // Preact listens under the DOM's own event name when the element has an `on…` property for it; this test DOM has none
  // for drop, so the listener sits under the name as written in JSX.
  const e = new Event(`on${type}` in textarea() ? type : type[0]?.toUpperCase() + type.slice(1), { bubbles: true, cancelable: true });
  Object.defineProperty(e, type === "paste" ? "clipboardData" : "dataTransfer", { value: { files, items: [], types: [...(files.length ? ["Files"] : []), ...(text !== undefined || !files.length ? ["text/plain"] : [])], getData: (kind: string) => (kind === "text/plain" || kind === "text" ? text ?? "" : "") } });
  await act(async () => { textarea().dispatchEvent(e); });
  await tick(12);
  // The preview follows the text a moment later.
  await act(async () => { await new Promise((r) => setTimeout(r, 160)); });
  await tick(2);
  return e.defaultPrevented;
}

describe("an image pasted or dropped into a note", () => {
  it("is kept with the note, named in its text, and shown in the preview", async () => {
    await mount();
    imageMocks.add.mockResolvedValue({});
    expect(await give("paste", [png()])).toBe(true);
    expect(imageMocks.add).toHaveBeenCalledTimes(1);
    const [noteId, sent, ws] = imageMocks.add.mock.calls[0] as [string, { imageId: string; data: string; mime: string; name: string }, string];
    expect([noteId, ws]).toEqual(["n_1", "local:ws_1"]);
    expect(sent).toEqual({ imageId: expect.stringMatching(/^i_[a-z0-9]+$/), data: b64(bytes(PNG, 400)), mime: "image/png", name: "shot.png" });
    // The text names the image on a line of its own, and that edit was saved before the image was sent.
    expect(textarea().value).toBe(`# Trip\nfirst line\n![shot](note-image:${sent.imageId})\n`);
    expect(apiMocks.update).toHaveBeenCalledWith("n_1", { text: textarea().value }, "local:ws_1");
    expect(apiMocks.update.mock.invocationCallOrder[0]).toBeLessThan(must(imageMocks.add.mock.invocationCallOrder[0]));
    const img = must(preview().querySelector<HTMLImageElement>("img.md-image"));
    expect(img.getAttribute("src")).toBe(`data:image/png;base64,${sent.data}`);
    expect(img.alt).toBe("shot");
    expect(sdk.toast).toHaveBeenCalledWith("Image added. It shows in Preview.");
    // Drawn from what was just kept: nothing is read back.
    expect(imageMocks.get).not.toHaveBeenCalled();
  });

  it("a dropped image is kept the same way", async () => {
    await mount();
    imageMocks.add.mockResolvedValue({});
    expect(await give("drop", [png("Map of [Oslo].png")])).toBe(true);
    expect(textarea().value).toMatch(/!\[Map of Oslo\]\(note-image:i_[a-z0-9]+\)/);
  });

  it("one over the cap is refused with its size and the limit, and nothing changes", async () => {
    await mount();
    expect(await give("paste", [png("big.png", 2_400_000)])).toBe(true);
    expect(sdk.toastError).toHaveBeenCalledWith("That image is 2.4 MB. A note keeps images up to 750 KB each.");
    expect(imageMocks.add).not.toHaveBeenCalled();
    expect(apiMocks.update).not.toHaveBeenCalled();
    expect(textarea().value).toBe(NOTE.text);
  });

  it("a file that is not an image Notes keeps is refused, whatever it calls itself", async () => {
    await mount();
    await give("paste", [new File(["<svg xmlns='http://www.w3.org/2000/svg'/>"], "x.svg", { type: "image/svg+xml" })]);
    expect(sdk.toastError).toHaveBeenCalledWith("That file is not an image Notes can keep. Notes keeps PNG, JPEG, GIF and WebP images.");
    await give("paste", [new File(["plain words"], "fake.png", { type: "image/png" })]);
    expect(sdk.toastError).toHaveBeenCalledTimes(2);
    expect(imageMocks.add).not.toHaveBeenCalled();
    expect(textarea().value).toBe(NOTE.text);
  });

  it("when the image cannot be kept, its words come out of the text again and the reason is said", async () => {
    await mount();
    imageMocks.add.mockRejectedValue(new Error("This note already keeps 20 images. Take one out of the note first."));
    await give("paste", [png()]);
    expect(sdk.toastError).toHaveBeenCalledWith("This note already keeps 20 images. Take one out of the note first.");
    expect(textarea().value).toBe(`${NOTE.text}\n`);
    expect(preview().querySelector("img")).toBeNull();
    expect(sdk.toast).not.toHaveBeenCalled();
  });

  it("a paste of plain text is left to the text box", async () => {
    await mount();
    expect(await give("paste", [])).toBe(false);
    expect(imageMocks.add).not.toHaveBeenCalled();
  });

  it("a paste that carries text and a picture of it (Word, a spreadsheet, a web page) pastes the text", async () => {
    await mount();
    expect(await give("paste", [png("clipboard.png")], "Quarterly totals\t42")).toBe(false);
    expect(imageMocks.add).not.toHaveBeenCalled();
    // only white space as text: the image is what was copied
    expect(await give("paste", [png()], " \n")).toBe(true);
    expect(imageMocks.add).toHaveBeenCalledTimes(1);
  });

  it("a dropped image file is kept whatever text rides along", async () => {
    await mount();
    expect(await give("drop", [png()], "shot.png")).toBe(true);
    expect(imageMocks.add).toHaveBeenCalledTimes(1);
  });
});

describe("the preview", () => {
  it("draws a kept image from the note, and says so when one is gone", async () => {
    imageMocks.get.mockImplementation(async (_note: string, id: string) => { if (id !== "i_here") throw new Error("gone"); return { imageId: id, mime: "image/jpeg", data: "/9j/AAAA", bytes: 6 }; });
    await mount([{ ...NOTE, text: "# Trip\n![the map](note-image:i_here)\n![old <one>](note-image:i_gone)\n![web](https://example.com/a.png)" }]);
    expect(imageMocks.get.mock.calls.map((c) => c.slice(0, 2))).toEqual([["n_1", "i_here"], ["n_1", "i_gone"]]);
    const imgs = [...preview().querySelectorAll<HTMLImageElement>("img")];
    expect(imgs.map((i) => [i.getAttribute("src"), i.alt])).toEqual([["data:image/jpeg;base64,/9j/AAAA", "the map"]]);
    expect(preview().querySelector(".md-image-words.missing")?.textContent).toBe("Image not found: old <one>");
    // An image on the web is never fetched: it stays the words it was.
    expect(preview().querySelector('img[src*="example.com"]')).toBeNull();
  });
});

describe("exporting a note with images", () => {
  function downloads() {
    const got: { name: string; text: Promise<string> }[] = [];
    let last: Blob | undefined;
    vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { last = b as Blob; return "blob:notes-test"; });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { if (last) got.push({ name: this.download, text: last.text() }); });
    return got;
  }
  const WITH = { ...NOTE, text: "# Trip\n![the map](note-image:i_here)\n![lost](note-image:i_gone)" };
  const exportAs = async (row: string) => {
    await press(must(host.querySelector<HTMLButtonElement>('.editor .bar [aria-label="More"]')));
    await press(must(menuRow(row)));
    await tick();
  };

  it("the web page and the Markdown file carry the image, and say which one they could not", async () => {
    const got = downloads();
    imageMocks.get.mockImplementation(async (_note: string, id: string) => { if (id !== "i_here") throw new Error("gone"); return { imageId: id, mime: "image/png", data: "iVBORw0KGgo=", bytes: 8 }; });
    await mount([WITH]);
    await exportAs("Export as web page");
    const html = await must(got[0]).text;
    expect(html).toContain('<img src="data:image/png;base64,iVBORw0KGgo=" alt="the map">');
    expect(html).toContain('<span class="left-out">[Image not included: lost]</span>');
    expect(sdk.toast).toHaveBeenLastCalledWith("Saving as Trip.html. 1 image is not in the file: it was not found.");
    await exportAs("Export as Markdown");
    const md = await must(got[1]).text;
    expect(md).toContain("![the map](data:image/png;base64,iVBORw0KGgo=)");
    expect(md).toContain("*(Image not included: lost)*");
    expect(sdk.toast).toHaveBeenLastCalledWith("Saving as Trip.md. 1 image is not in the file: it was not found.");
  });
});

describe("prepareImage", () => {
  it("makes a still image over the cap smaller when this frame can, and says it did", async () => {
    const small = new Blob([bytes([0xff, 0xd8, 0xff, 0xe0], 5000)], { type: "image/jpeg" });
    const shrink = vi.fn(async () => small);
    const out = await prepareImage(png("big.png", MAX_IMAGE_BYTES + 10), shrink);
    expect(shrink).toHaveBeenCalledTimes(1);
    expect(out).toMatchObject({ mime: "image/jpeg", bytes: 5000, shrunk: true });
  });
  it("refuses when the smaller copy is still too large, and never shrinks a GIF", async () => {
    const still = new Blob([bytes([0xff, 0xd8, 0xff, 0xe0], MAX_IMAGE_BYTES + 1)]);
    await expect(prepareImage(png("big.png", 3_000_000), async () => still)).rejects.toThrow("That image is 3.0 MB. A note keeps images up to 750 KB each. It is still too large after being made smaller.");
    const shrink = vi.fn(async () => null);
    await expect(prepareImage(new File([bytes([0x47, 0x49, 0x46, 0x38], 900_000)], "a.gif", { type: "image/gif" }), shrink)).rejects.toThrow("That image is 900 KB. A note keeps images up to 750 KB each.");
    expect(shrink).not.toHaveBeenCalled();
  });
  it("keeps an image within the cap exactly as it is", async () => {
    const out = await prepareImage(png("ok.png", 1234), async () => { throw new Error("not used"); });
    expect(out).toEqual({ data: b64(bytes(PNG, 1234)), mime: "image/png", bytes: 1234, shrunk: false });
  });
});
