// @vitest-environment happy-dom
// Compress, extract and picture previews, as a person meets them: the view runs against the real worker on a fake disk.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { MAX_IMAGE_PREVIEW_BYTES } from "../src/ImagePreview";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { menuItem, moreRow, openMore, press } from "./menus";
import { buildZip } from "./zip-fixtures";

const disk = vi.hoisted(() => ({ fake: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx> }));
vi.mock("../src/api", () => {
  const ctx = () => disk.fake.ctx;
  return {
    explain: (e: unknown) => String((e as Error).message),
    api: {
      list: async (path = "", includeHidden = false) => {
        const reply = await worker["files.list.v1"]({ path, includeHidden }, ctx());
        const lower = (name: string) => name.toLowerCase();
        reply.entries.sort((a, b) => Number(b.kind === "dir") - Number(a.kind === "dir") || (lower(a.name) < lower(b.name) ? -1 : lower(a.name) > lower(b.name) ? 1 : 0));
        return reply;
      },
      search: (query: string, path = "") => worker["files.search.v1"]({ query, path }, ctx()),
      read: (path: string, options?: { trackRecent?: boolean }) => worker["files.read.v1"]({ path, ...options }, ctx()),
      checkpoints: (path?: string) => worker["files.checkpoint.list.v1"](path ? { path } : {}, ctx()),
      recent: () => worker["files.widget.recent.v1"]({ limit: 20 }, ctx()),
      bookmarks: () => worker["files.bookmark.list.v1"](undefined, ctx()),
      zip: (path: string) => worker["files.zip.v1"]({ path }, ctx()),
      unzip: (path: string) => worker["files.unzip.v1"]({ path }, ctx()),
    },
  };
});
const sdk = vi.hoisted(() => ({ toast: vi.fn(), fsRead: vi.fn() }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "fixture" },
  view: { params: {}, slot: "full-page" },
  on: () => () => {},
  handle: () => () => {},
  ui: { setTitle: () => {}, toast: sdk.toast, toastError: () => {} },
  kv: { get: async () => undefined, set: async () => {} },
  fs: { read: sdk.fsRead },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const root = document.body.appendChild(document.createElement("div"));
const blobs = new Map<string, Blob>();
const revoked: string[] = [];
const urls = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
beforeEach(() => {
  let n = 0;
  URL.createObjectURL = (blob: Blob | MediaSource) => { const url = `blob:fixture/${++n}`; blobs.set(url, blob as Blob); return url; };
  URL.revokeObjectURL = (url: string) => { revoked.push(url); };
  // The app reads a picture's bytes straight from host.fs, as base64, by its workspace path.
  sdk.fsRead.mockImplementation(async (path: string, opts?: { encoding?: string }) =>
    (await disk.fake.ctx.cap<{ content: string }>("host.fs", "read", { path, ...opts })).content);
});
afterEach(async () => {
  await act(() => render(null, root));
  sdk.toast.mockClear(); sdk.fsRead.mockReset();
  blobs.clear(); revoked.length = 0;
  URL.createObjectURL = urls.create; URL.revokeObjectURL = urls.revoke;
});

const text = (s: string) => new TextEncoder().encode(s);
const put = (path: string, bytes: Uint8Array) => { disk.fake.files.set(path, { content: "", kind: "file", mtime: 100, bytes }); };
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
async function mount(files: Record<string, string>, binary: Record<string, Uint8Array> = {}) {
  disk.fake = fakeCtx(files);
  for (const [path, bytes] of Object.entries(binary)) put(path, bytes);
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector('[role="listbox"][aria-label="Files and folders"]')).not.toBeNull());
  await settle();
}
const rows = () => [...root.querySelectorAll('[role="listbox"] [role="option"] .file-name')].map((el) => el.textContent);
const toasts = () => sdk.toast.mock.calls.map((c) => String(c[0]));
const enter = async (name: string) => {
  const row = [...root.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((r) => r.querySelector(".file-name")?.textContent === name);
  await press(row);
  await settle();
};
const preview = () => root.querySelector<HTMLElement>(".preview-column");
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0x00, 0xfe]);

it("compresses the open file to a zip beside it", async () => {
  await mount({ "README.md": "# Hello ".repeat(50) });
  await press(moreRow(root, "Compress to zip"));
  await settle();
  expect(rows()).toEqual(["README.md", "README.zip"]);
  expect(toasts()).toContain("Compressed as README.zip.");
  expect(disk.fake.files.get("README.md")?.content).toBe("# Hello ".repeat(50));
});

it("offers Extract only for a zip, and extracts it into a new folder without touching the one that is there", async () => {
  await mount({ "README.md": "r", "photos/mine.txt": "mine" }, { "photos.zip": buildZip([{ name: "a.txt", data: text("a") }, { name: "sub/b.txt", data: text("b") }]) });
  await enter("README.md");
  expect(moreRow(root, "Extract zip")).toBeNull();
  await enter("photos.zip");
  await press(moreRow(root, "Extract zip"));
  await settle();
  expect(toasts()).toContain("Extracted to photos 2.");
  expect(rows()).toEqual(["photos", "photos 2", "photos.zip", "README.md"]);
  expect(disk.fake.files.get("photos 2/sub/b.txt")?.content).toBe("b");
  expect([...disk.fake.files.keys()].filter((k) => k.startsWith("photos/"))).toEqual(["photos/mine.txt"]);
});

it("says in plain words why an unsafe zip was not extracted, and writes nothing", async () => {
  await mount({}, { "odd.zip": buildZip([{ name: "../outside.txt", data: text("x") }]) });
  await enter("odd.zip");
  await press(moreRow(root, "Extract zip"));
  await settle();
  expect(root.querySelector(".error-note")?.textContent).toContain("This zip holds “../outside.txt”, which would be written outside the new folder. Nothing was extracted.");
  expect([...disk.fake.files.keys()]).toEqual(["odd.zip"]);
  expect(rows()).toEqual(["odd.zip"]);
});

it("keeps Compress folder behind More… with the folder's other actions", async () => {
  await mount({ "drafts/a.md": "a ".repeat(100), "README.md": "r" });
  await enter("drafts");
  await openMore(root);
  expect(menuItem("Compress folder to zip")).toBeNull();
  expect(document.querySelectorAll('[role="menu"] [role="menuitem"]').length).toBeLessThanOrEqual(10);
  await press(menuItem("More…"));
  await press(menuItem("Compress folder to zip"));
  await settle();
  expect(toasts()).toContain("Compressed as drafts.zip.");
  expect(disk.fake.files.has("drafts.zip")).toBe(true);
});

it("keeps the file's More inside the menu budget", async () => {
  await mount({}, { "photos.zip": buildZip([{ name: "a.txt", data: text("a") }]) });
  await enter("photos.zip");
  await openMore(root, "file");
  expect(document.querySelectorAll('[role="menu"] [role="menuitem"]').length).toBeLessThanOrEqual(10);
});

it.each([["shot.png", "image/png"], ["photo.JPG", "image/jpeg"], ["anim.gif", "image/gif"], ["pic.webp", "image/webp"]])("previews %s as a picture", async (name, type) => {
  await mount({}, { [name]: PNG });
  await enter(name);
  const img = preview()?.querySelector<HTMLImageElement>("img.image-preview");
  expect(img?.getAttribute("alt")).toBe(name);
  const blob = blobs.get(img?.getAttribute("src") ?? "");
  expect(blob?.type).toBe(type);
  expect(new Uint8Array(await (blob as Blob).arrayBuffer())).toEqual(PNG);
  expect(sdk.fsRead).toHaveBeenCalledWith(`\${workspace}/${name}`, { encoding: "base64" });
});

it("shows an SVG as a picture and never puts its markup in the page", async () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" onload="window.pwned = 1"><script>window.pwned = 1</script><foreignObject><iframe src="https://example.invalid"></iframe></foreignObject><circle id="from-file" r="4"/></svg>';
  await mount({ "logo.svg": svg });
  await enter("logo.svg");
  const img = preview()?.querySelector<HTMLImageElement>("img.image-preview");
  const blob = blobs.get(img?.getAttribute("src") ?? "");
  expect(blob?.type).toBe("image/svg+xml");
  expect(await (blob as Blob).text()).toBe(svg);
  // The file is only ever the source of an <img>, where scripts do not run and nothing else is loaded.
  expect(document.querySelector("#from-file, script[data-from-file], iframe")).toBeNull();
  const content = preview()?.querySelector(".preview-content");
  expect(content?.querySelector("svg, script, iframe, foreignObject")).toBeNull();
  expect(content?.innerHTML).not.toContain("from-file");
  expect(content?.innerHTML).not.toContain("onload");
  expect((window as unknown as { pwned?: number }).pwned).toBeUndefined();
});

it("does not read a picture over the size cap, and says so", async () => {
  await mount({}, { "huge.png": new Uint8Array(MAX_IMAGE_PREVIEW_BYTES + 1) });
  await enter("huge.png");
  expect(preview()?.querySelector("img")).toBeNull();
  expect(preview()?.textContent).toContain("This picture is larger than 5.0 MB, the most Files can show here.");
  expect(sdk.fsRead).not.toHaveBeenCalled();
});

it("says so when the picture cannot be read or shown, and lets go of it when another file opens", async () => {
  await mount({ "notes.md": "# n" }, { "ok.png": PNG, "gone.png": PNG, "broken.png": PNG });
  sdk.fsRead.mockImplementation(async (path: string, opts?: { encoding?: string }) => {
    if (path.endsWith("gone.png")) throw new Error("file not found");
    return (await disk.fake.ctx.cap<{ content: string }>("host.fs", "read", { path, ...opts })).content;
  });
  await enter("gone.png");
  expect(preview()?.querySelector("img")).toBeNull();
  expect(preview()?.textContent).toContain("Files could not read this picture. file not found");
  await enter("broken.png");
  const img = preview()?.querySelector<HTMLImageElement>("img.image-preview");
  await act(() => { img?.dispatchEvent(new Event("error")); });
  expect(preview()?.querySelector("img")).toBeNull();
  expect(preview()?.textContent).toContain("Files could not show this picture. The file may be damaged or not really a PNG picture.");
  await enter("ok.png");
  const url = preview()?.querySelector("img.image-preview")?.getAttribute("src") ?? "";
  expect(url).toMatch(/^blob:/);
  await enter("notes.md");
  expect(revoked).toContain(url);
});

it("says which kinds of picture it does not show", async () => {
  await mount({}, { "scan.bmp": PNG });
  await enter("scan.bmp");
  expect(preview()?.querySelector("img")).toBeNull();
  expect(preview()?.textContent).toContain("Files shows PNG, JPEG, GIF, WebP and SVG pictures. This kind is not shown here.");
  expect(sdk.fsRead).not.toHaveBeenCalled();
});
