// @vitest-environment happy-dom
// Flow SET-33: Settings › Developer › Install from file takes a dropped or chosen .minipkg, reads its manifest and SHA-256 in
// the page, shows what it is, that it carries no signature Mini can check and the permissions it asks for, and only then
// hands it to the usual install (source `bytes`, the host's review asks for each permission).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { deflateRawSync } from "node:zlib";
import { createHash } from "node:crypto";
import { PackageDropZone, PackagePreviewCard, type PackagePick } from "../settings/PackageDrop";
import { MAX_PACKAGE_BYTES, fileProblem, previewChip, previewOfInspect, readPackage, zipEntry } from "../settings/packageRead";
/** The value, or a failed test naming what was missing. */
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

/** A zip with one entry per file; `deflate` packs them the way most zip tools do. */
function zip(files: Record<string, string>, deflate = false): Uint8Array {
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [], central: Uint8Array[] = [];
  let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = enc.encode(name), raw = enc.encode(text), data = deflate ? new Uint8Array(deflateRawSync(raw)) : raw;
    const l = new Uint8Array(30 + n.length + data.length), lv = new DataView(l.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(8, deflate ? 8 : 0, true); lv.setUint32(18, data.length, true); lv.setUint32(22, raw.length, true); lv.setUint16(26, n.length, true);
    l.set(n, 30); l.set(data, 30 + n.length);
    const c = new Uint8Array(46 + n.length), cv = new DataView(c.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(10, deflate ? 8 : 0, true); cv.setUint32(20, data.length, true); cv.setUint32(24, raw.length, true); cv.setUint16(28, n.length, true); cv.setUint32(42, off, true);
    c.set(n, 46);
    locals.push(l); central.push(c); off += l.length;
  }
  const csize = central.reduce((a, c) => a + c.length, 0);
  const e = new Uint8Array(22), ev = new DataView(e.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, central.length, true); ev.setUint16(10, central.length, true); ev.setUint32(12, csize, true); ev.setUint32(16, off, true);
  const out = new Uint8Array(off + csize + 22);
  let p = 0;
  for (const part of [...locals, ...central, e]) { out.set(part, p); p += part.length; }
  return out;
}
const MANIFEST = { id: "dev.example.notesplus", name: "Notes Plus", version: "0.3.0", publisher: { name: "Example Co" }, capabilities: [{ id: "storage.kv" }, { id: "net.fetch", reason: "Sync your notes", constraints: { hosts: ["notes.example"] } }, { id: "clipboard.read" }] };
const file = (bytes: Uint8Array, name = "notes-plus-0.3.0.minipkg") => ({ name, size: bytes.length, arrayBuffer: async () => bytes.slice().buffer, type: "" }) as unknown as File;

describe("reading a package in the page", () => {
  it("reads a stored or a deflated manifest, the SHA-256 and the permissions", async () => {
    for (const deflate of [false, true]) {
      const bytes = zip({ "index.html": "<p>hi</p>", "manifest.json": JSON.stringify(MANIFEST) }, deflate);
      const { preview, base64 } = await readPackage(file(bytes));
      expect(preview).toMatchObject({ appId: "dev.example.notesplus", name: "Notes Plus", version: "0.3.0", publisher: "Example Co", from: "file", grants: 2 });
      expect(preview.sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
      expect(preview.lines.map((l) => [l.id, l.asks])).toEqual([["storage.kv", false], ["net.fetch", true], ["clipboard.read", true]]);
      expect(preview.lines[1]?.reason).toBe("Sync your notes");
      expect(Buffer.from(base64, "base64").equals(Buffer.from(bytes))).toBe(true);
    }
  });
  it("finds a named entry or says it is missing", async () => {
    expect(await zipEntry(zip({ "a.txt": "x" }), "manifest.json")).toBeNull();
    await expect(readPackage(file(zip({ "a.txt": "x" })))).rejects.toThrow("no manifest.json");
    await expect(readPackage(file(zip({ "manifest.json": "{nope" })))).rejects.toThrow("not valid JSON");
    await expect(readPackage(file(new TextEncoder().encode("not a zip at all, just text")))).rejects.toThrow("not a valid .minipkg");
  });
  it("refuses what the host would refuse, before reading it", () => {
    expect(fileProblem({ name: "notes.zip", size: 10 })).toBe("That is not a .minipkg file.");
    expect(fileProblem({ name: "a.minipkg", size: 0 })).toBe("That file is empty.");
    expect(fileProblem({ name: "a.MINIPKG", size: MAX_PACKAGE_BYTES + 1 })).toContain("larger than 50 MB");
    expect(fileProblem({ name: "a.minipkg", size: 10 })).toBeNull();
  });
  it("says what the preview chip says, from the file or from the host's preview of a path", () => {
    expect(previewChip({ grants: 2 })).toBe("No signature · publisher not verified · asks for 2 permissions");
    expect(previewChip({ grants: 0 })).toBe("No signature · publisher not verified · asks for nothing");
    const p = previewOfInspect({ appId: "a.b", name: "", version: "1", publisher: "P", sha256: "ab", capabilities: [{ id: "notify", autoGranted: true }, { id: "net.fetch", label: "Reach the web", autoGranted: false }] });
    expect(p).toMatchObject({ name: "a.b", grants: 1, from: "path" });
    expect(p.lines[1]?.title).toBe("Reach the web");
  });
});

describe("the drop zone and the preview", () => {
  let root: HTMLDivElement;
  // happy-dom has no `ondrop` on elements, so Preact would listen for "Drop"; browsers have it, and so does this test.
  if (!("ondrop" in HTMLElement.prototype)) Object.defineProperty(HTMLElement.prototype, "ondrop", { value: null, writable: true, configurable: true });
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { act(() => render(null, root)); root.remove(); });

  const drop = async (zone: HTMLElement, files: File[]) => {
    const ev = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(ev, "dataTransfer", { value: { files: Object.assign(files, { item: (i: number) => files[i] }), types: ["Files"] } });
    await act(async () => { zone.dispatchEvent(ev); });
    for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  };

  it("reads a dropped package and hands on its preview and a bytes source", async () => {
    const onRead = vi.fn();
    act(() => render(h(PackageDropZone, { onRead }), root));
    expect([...root.querySelectorAll("button")].some((b) => b.textContent?.includes("Choose…"))).toBe(true);
    expect(root.querySelector<HTMLInputElement>('input[type="file"]')?.accept).toBe(".minipkg");
    await drop(must(root.querySelector<HTMLElement>('[data-testid="package-drop"]'), "drop zone"), [file(zip({ "manifest.json": JSON.stringify(MANIFEST) }))]);
    expect(onRead).toHaveBeenCalledTimes(1);
    const pick = must(onRead.mock.calls[0], "a read")[0] as PackagePick;
    expect(pick.preview.name).toBe("Notes Plus");
    expect(pick.source).toMatchObject({ kind: "bytes" });
    expect(typeof pick.source.base64).toBe("string");
  });
  it("says what is wrong with a file it cannot take", async () => {
    const onRead = vi.fn();
    act(() => render(h(PackageDropZone, { onRead }), root));
    await drop(must(root.querySelector<HTMLElement>('[data-testid="package-drop"]'), "drop zone"), [file(new Uint8Array([1, 2, 3]), "photo.png")]);
    expect(onRead).not.toHaveBeenCalled();
    expect(root.querySelector('[role="alert"]')?.textContent).toBe("That is not a .minipkg file.");
  });
  it("shows the signature state and the permissions before Review and install", async () => {
    const { preview } = await readPackage(file(zip({ "manifest.json": JSON.stringify(MANIFEST) })));
    const onInstall = vi.fn(), onCancel = vi.fn();
    act(() => render(h(PackagePreviewCard, { preview, onInstall, onCancel }), root));
    const card = must(root.querySelector<HTMLElement>('[data-testid="package-preview"]'), "preview");
    expect(card.textContent).toContain("No signature · publisher not verified · asks for 2 permissions");
    expect(card.textContent).toContain("By Example Co (not verified)");
    expect(card.textContent).toContain("Sync your notes");
    expect(card.querySelectorAll('ul[aria-label="Permissions it asks for"] li')).toHaveLength(2);
    act(() => must([...card.querySelectorAll("button")].find((b) => b.textContent?.includes("Review and install")), "Review and install").click());
    expect(onInstall).toHaveBeenCalledTimes(1);
  });
});
