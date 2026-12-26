// @vitest-environment happy-dom
// Quick look and details (Labs), as a person meets them: keys on the list, the window over it, and the panel beside the preview.
import { createHash } from "node:crypto";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { previewOf } from "../src/core";
import { pathSafety, WORKSPACE } from "../src/policy";
import { build } from "./zip-build";
import { bytes, exifSeg, jpeg, PHONE, tiff } from "./build-picture";
import { office, word } from "./office-files";
import { menuItem, openMore } from "./menus";

const h = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, workspace: "one", listeners: new Map<string, Set<(v: unknown) => void>>(), files: {} as Record<string, Uint8Array>, kv: new Map<string, unknown>(), copied: "", reads: 0, gate: undefined as Promise<void> | undefined, send: vi.fn(async () => ({ ok: true })) }));
const slice = (path: string, from: number, to: number) => { h.reads++; const file = h.files[path.slice(WORKSPACE.length + 1)]; if (!file) throw Object.assign(new Error("gone"), { code: "not_found" }); return file.slice(from, to); };
vi.mock("../src/api", () => ({ explain: (e: Error) => e.message, api: {
  list: async (folder = "") => {
    if (folder) await h.gate;
    const at = folder ? `${folder}/` : "", seen = new Map<string, unknown>();
    for (const [i, path] of Object.keys(h.files).entries()) {
      if (!path.startsWith(at)) continue;
      const [name = "", ...deeper] = path.slice(at.length).split("/"), own = `${at}${name}`, safe = pathSafety(own);
      if (deeper.length) seen.set(name, { path: own, name, kind: "dir", size: 0, mtime: 1_700_000_000_000, hidden: false, blocked: false });
      else seen.set(name, { path: own, name, kind: "file", size: h.files[path]?.length ?? 0, mtime: 1_700_000_000_000 + i * 86_400_000, hidden: name.startsWith("."), blocked: safe.blocked, blockReason: safe.reason });
    }
    return { path: folder, entries: [...seen.values()].sort((a, b) => Number((b as { kind: string }).kind === "dir") - Number((a as { kind: string }).kind === "dir")) };
  },
  read: async (path: string) => { const file = h.files[path] ?? new Uint8Array(); let text = "\0"; try { text = new TextDecoder("utf-8", { fatal: true }).decode(file); } catch { /* not text */ } return { path, size: file.length, preview: previewOf(path, text, file.length) }; },
  recent: async () => ({ items: [] }), bookmarks: async () => ({ bookmarks: [] }), checkpoints: async () => ({ checkpoints: [] }),
} }));
vi.mock("@mini/sdk", () => ({ mini: {
  get settings() { return h.settings; }, get context() { return { workspace: h.workspace }; }, view: { params: {}, slot: "full-page" },
  on: (name: string, fn: (v: unknown) => void) => { const set = h.listeners.get(name) ?? new Set(); set.add(fn); h.listeners.set(name, set); return () => { set.delete(fn); }; },
  handle: () => () => {}, ui: { setTitle: () => {}, toast: () => {}, toastError: () => {} }, intents: { send: h.send },
  kv: { get: async (key: string) => h.kv.get(key), set: async (key: string, value: unknown) => { h.kv.set(key, value); } },
  fs: {
    watch: async () => () => {}, stat: async (path: string) => { const file = h.files[path.slice(WORKSPACE.length + 1)]; return file ? { exists: true, kind: "file", size: file.length, mtime: 5 } : { exists: false }; },
    read: async (path: string, o?: { offset?: number; length?: number }) => { const got = slice(path, o?.offset ?? 0, (o?.offset ?? 0) + (o?.length ?? 1e9)), text = btoa(String.fromCharCode(...got)); return o?.length === undefined ? text : { data: text, size: got.length, eof: true }; },
    fetchBlobRange: async (path: string, { start, end }: { start: number; end: number }) => new Response(slice(path, start, end + 1) as BodyInit, { status: 206, headers: { etag: '"1"' } }),
  },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const text = (words: string) => new TextEncoder().encode(words), par = (words: string) => `<w:p><w:r><w:t>${words}</w:t></w:r></w:p>`;
const PHOTO = jpeg([exifSeg(tiff({ main: PHONE, exif: { 36867: "2026:05:03 17:42:10" } }))]);
let root: HTMLDivElement;
beforeEach(() => {
  h.settings = { labsLook: true }; h.workspace = "one"; h.kv.clear(); h.copied = ""; h.reads = 0; h.gate = undefined; h.send.mockClear();
  h.files = {
    "Trip/Day 1/beach.jpg": PHOTO, "Trip/plan.md": text("# Plan\n\nSwim first"), "Trip/costs.csv": text("what,much\ntrain,20\nbed,80\n"),
    "notes.txt": text("one two three\nfour\n"), "beach.jpg": PHOTO, "lease.docx": office(word(par("The rent is due"))), "pack.zip": build([{ name: "In/a.txt", data: "hello" }]), "odd.bin": bytes([1, 0, 2, 0, 255]), "secret.pem": text("KEY"),
  };
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (words: string) => { h.copied = words; } } });
  root = document.createElement("div"); document.body.append(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); h.listeners.clear(); });
const list = () => root.querySelector<HTMLElement>(".file-list") as HTMLElement, win = () => root.querySelector<HTMLElement>(".look-win"), panel = () => root.querySelector<HTMLElement>(".look-panel");
const mount = async () => { await act(async () => { render(<App />, root); }); await vi.waitFor(() => expect(root.querySelectorAll(".file-row").length).toBeGreaterThan(5)); };
const key = (name: string, on: Element | null = document.activeElement, more: KeyboardEventInit = {}) => act(async () => { (on ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...more })); });
const click = (el: Element | null | undefined, more: MouseEventInit = {}) => act(async () => { if (!el) throw new Error("nothing to press"); el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...more })); });
const row = (name: string) => [...root.querySelectorAll<HTMLElement>(".file-row")].find((el) => el.textContent?.includes(name));
/** Opens a row, and leaves the keyboard in the list. */
const stand = async (name: string) => { await click(row(name)); list().focus(); };
const button = (within: ParentNode | null, label: string) => [...within?.querySelectorAll<HTMLElement>("button") ?? []].find((b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label);
const title = () => win()?.querySelector("h2")?.textContent;
const facts = (within: ParentNode | null) => Object.fromEntries([...within?.querySelectorAll(".look-fact") ?? []].map((el) => [el.querySelector("dt")?.textContent ?? "", el.querySelector(".look-value")?.firstChild?.textContent ?? ""]));

it("does nothing while the switch is off", async () => {
  h.settings = {};
  await mount();
  await stand("notes.txt");
  await key(" ", list());
  await key("y", list(), { ctrlKey: true });
  await key("Enter", list(), { altKey: true });
  expect(win()).toBeNull();
  expect(panel()).toBeNull();
  expect(root.querySelector(".look-buttons")).toBeNull();
  await openMore(root, "file");
  expect(menuItem("Quick look")).toBeNull();
});

it("Space shows the row large, arrows go on, and Space again leaves the keyboard in the list on the last one seen", async () => {
  await mount();
  await stand("notes.txt");
  await key(" ", list());
  // The first look brings its code in, which takes a while on a busy machine.
  await vi.waitFor(() => expect(win()?.textContent).toContain("four"), { timeout: 4000 });
  expect(title()).toBe("notes.txt");
  expect(win()?.contains(document.activeElement)).toBe(true);
  // Text that is not longer than the window has no down of its own, so the arrow goes on too.
  await key("ArrowRight");
  expect(title()).toBe("beach.jpg");
  await key("ArrowDown");
  expect(title()).toBe("lease.docx");
  await vi.waitFor(() => expect(win()?.textContent).toContain("The rent is due"));
  await key("ArrowRight");
  await vi.waitFor(() => expect(win()?.querySelector(".look-pack")?.textContent).toContain("a.txt"));
  await key("ArrowRight");
  await vi.waitFor(() => expect(win()?.textContent).toContain("Files can't show this kind of file."));
  expect(win()?.querySelector(".look-cannot dl")?.textContent).toContain("5 B");
  await key("ArrowRight");
  expect(win()?.textContent).toContain("Secret or private-key files are blocked.");
  await key("ArrowLeft");
  await key(" ");
  expect(win()).toBeNull();
  await vi.waitFor(() => expect(document.activeElement).toBe(list()));
  expect(root.querySelector(".file-row.selected")?.textContent).toContain("odd.bin");
});

it("Escape closes it, and a folder shows what it holds, one press deeper and back", async () => {
  await mount();
  await key("Home", list());
  await key(" ", list());
  await vi.waitFor(() => expect(win()?.querySelectorAll(".look-inside li").length).toBe(3));
  await click(button(win(), "plan.md"));
  await vi.waitFor(() => expect(win()?.textContent).toContain("Swim first"));
  expect(title()).toBe("plan.md");
  await click(button(win(), "Back to Trip"));
  expect(title()).toBe("Trip");
  await key("Escape");
  expect(win()).toBeNull();
});

it("goes through the picked files as a set of their own, and Ctrl and Space still picks", async () => {
  h.settings = { labsLook: true, labsPick: true };
  await mount();
  await click(row("notes.txt"), { ctrlKey: true });
  await click(row("lease.docx"), { ctrlKey: true });
  list().focus();
  await key(" ", list());
  await vi.waitFor(() => expect(win()?.querySelector(".look-count")?.textContent).toBe("2 of 2 picked"));
  expect(win()?.querySelectorAll(".look-strip button").length).toBe(2);
  // At the last one the button that got there is out of use, so the keys go on from the large view.
  await key("ArrowLeft");
  expect(title()).toBe("notes.txt");
  button(win(), "Next")?.focus();
  await click(button(win(), "Next"));
  expect(title()).toBe("lease.docx");
  expect(document.activeElement).toBe(win()?.querySelector(".look-stage"));
  await key("ArrowLeft");
  expect(title()).toBe("notes.txt");
  await key(" ");
  await key(" ", list(), { ctrlKey: true });
  expect(root.querySelectorAll(".file-row.picked").length).toBe(1);
});

it("the panel tells of the open file, follows the row, copies a fact, and is open again the next time", async () => {
  await mount();
  await stand("notes.txt");
  await key("Enter", list(), { altKey: true });
  await vi.waitFor(() => expect(facts(panel())).toMatchObject({ Kind: "Plain text", Place: "Workspace", Words: "4", Lines: "2" }));
  await click(button(panel(), "Copy place"));
  expect(h.copied).toBe("notes.txt");
  await stand("beach.jpg");
  await vi.waitFor(() => expect(facts(panel())).toMatchObject({ Kind: "Picture (JPEG)", Dimensions: "40 × 30", Camera: "Google Pixel 8" }));
  expect(h.kv.get("files:details")).toBe(true);
  await click(button(panel(), "Close details"));
  expect(panel()).toBeNull();
  expect(h.kv.get("files:details")).toBe(false);
});

it("works out a checksum on a press only, and says whether a pasted one is the same", async () => {
  await mount();
  await stand("notes.txt");
  await key("Enter", list(), { altKey: true });
  await vi.waitFor(() => expect(facts(panel()).Words).toBe("4"));
  expect(panel()?.querySelector(".look-sum-code")).toBeNull();
  await click(button(panel(), "Work it out"));
  const sum = (name: string) => createHash(name).update(h.files["notes.txt"] ?? "").digest("hex");
  await vi.waitFor(() => expect(panel()?.querySelector(".look-sum-code code")?.textContent).toBe(sum("sha256")));
  const field = panel()?.querySelector<HTMLInputElement>(".look-sum input") as HTMLInputElement, paste = (words: string) => act(async () => { field.value = words; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await paste(`sha256:${sum("sha256").toUpperCase()}`);
  expect(panel()?.querySelector(".look-sum-says.same")).not.toBeNull();
  await paste("0".repeat(64));
  expect(panel()?.querySelector(".look-sum-says.differs")).not.toBeNull();
  // An MD5 is worked out by itself when one is pasted.
  await paste(`${sum("md5")}  notes.txt`);
  await vi.waitFor(() => expect(panel()?.querySelector(".look-sum-says.same")).not.toBeNull());
  expect(panel()?.querySelector(".look-sum-kind")?.textContent).toBe("MD5");
});

it("counts a folder while it can be stopped, and several picked things together", async () => {
  h.settings = { labsLook: true, labsPick: true };
  await mount();
  let open = () => {};
  h.gate = new Promise((ok) => { open = ok; });
  h.kv.set("files:details", true);
  await openMore(root);
  await click(menuItem("More…"));
  await click(menuItem("Details of the workspace"));
  await vi.waitFor(() => expect(button(panel(), "Stop")).toBeTruthy());
  await click(button(panel(), "Stop"));
  await act(async () => { open(); });
  await vi.waitFor(() => expect(panel()?.textContent).toContain("You stopped after"));
  h.gate = undefined;
  await click(row("Trip"), { ctrlKey: true });
  await click(row("notes.txt"), { ctrlKey: true });
  await vi.waitFor(() => expect(facts(panel())).toMatchObject({ Files: "4", Folders: "2" }));
  expect(panel()?.textContent).toContain("2 things picked");
  expect(panel()?.querySelector(".look-kinds")?.textContent).toMatch(/Documents2/);
});
