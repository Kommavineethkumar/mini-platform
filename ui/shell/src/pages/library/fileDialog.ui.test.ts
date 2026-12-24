// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { FileDialog } from "./FileDialog";
import { zip } from "../tests/packageZip";

let root: HTMLElement;
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing value"); return v; };
const onInstall = vi.fn();
const zone = () => root.ownerDocument.querySelector<HTMLElement>('[data-testid="pkg-drop"]')!;
const PASCAL: Record<string, string> = { dragover: "DragOver", drop: "Drop", dragenter: "DragEnter" };
function dispatchDrop(type: string, data: Record<string, string>, files: unknown[] = []) {
  const el = zone();
  const ev = new Event(`on${type}` in el ? type : must(PASCAL[type]), { bubbles: true, cancelable: true });
  Object.defineProperty(ev, "dataTransfer", { value: { getData: (t: string) => data[t] ?? "", files, dropEffect: "" } });
  el.dispatchEvent(ev);
}
async function drop(type: string, data: Record<string, string>, files: unknown[] = []) {
  await act(async () => { dispatchDrop(type, data, files); await new Promise((r) => setTimeout(r, 0)); });
}
const pathField = () => root.ownerDocument.querySelector<HTMLInputElement>("input.inp")!;

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(FileDialog, { onClose: vi.fn(), onInstall }), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.clearAllMocks(); });

it("highlights while a file is over it and fills the path from a Finder drop", async () => {
  await drop("dragover", {});
  expect(zone().classList.contains("over")).toBe(true);
  await drop("drop", { "text/uri-list": "file:///Users/me/Builds/notes-1.0.0.minipkg" });
  expect(zone().classList.contains("over")).toBe(false);
  expect(pathField().value).toBe("/Users/me/Builds/notes-1.0.0.minipkg");
  expect(root.ownerDocument.body.textContent).toContain("Ready to install notes-1.0.0.minipkg.");
  const go = [...root.ownerDocument.querySelectorAll("button")].find((b) => b.textContent === "Continue")!;
  act(() => go.click());
  expect(onInstall).toHaveBeenCalledWith({ kind: "file", path: "/Users/me/Builds/notes-1.0.0.minipkg" }, "notes-1.0.0");
});

it("explains a dropped file that is not a package", async () => {
  await drop("drop", { "text/uri-list": "file:///Users/me/notes.zip" });
  expect(root.ownerDocument.body.textContent).toContain("The file should end in .minipkg.");
});

/** A package that is read when `finish` says so. */
function slowFile(name: string) {
  const bytes = zip({ "manifest.json": JSON.stringify({ id: "dev.example.lunch", name: "Team lunch", version: "1.0.2" }) });
  let finish = () => {};
  const read = new Promise<void>((r) => { finish = r; });
  const arrayBuffer = vi.fn(async () => { await read; return bytes.slice().buffer; });
  return { file: { name, size: bytes.length, arrayBuffer } as unknown as File, base64: Buffer.from(bytes).toString("base64"), finish, arrayBuffer };
}
const text = () => root.ownerDocument.body.textContent ?? "";
const go = () => [...root.ownerDocument.querySelectorAll("button")].find((b) => b.textContent === "Continue") as HTMLButtonElement;
const after = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
/** Reading a file takes a few turns: wait for what it says. */
const says = (what: string) => vi.waitFor(async () => { await after(); expect(text()).toContain(what); });
const pick = async (file: File) => {
  const el = root.ownerDocument.querySelector<HTMLInputElement>('input[type="file"]');
  if (!el) throw new Error("no file input");
  Object.defineProperty(el, "files", { value: [file], configurable: true });
  await act(async () => { el.dispatchEvent(new Event("change", { bubbles: true })); await new Promise((r) => setTimeout(r, 0)); });
};

it.each(["chosen", "dropped"] as const)("takes a %s file by what it holds, so nobody has to know its path", async (how) => {
  const f = slowFile("lunch.minipkg"); f.finish();
  if (how === "chosen") await pick(f.file); else await drop("drop", {}, [f.file]);
  await says("Ready to install Team lunch.");
  act(() => go().click());
  expect(onInstall).toHaveBeenCalledExactlyOnceWith({ kind: "bytes", base64: f.base64 }, "Team lunch");
});

it("says what is wrong with a file that is not an app, and does not continue with it", async () => {
  await pick(new File(["hello"], "notes.txt"));
  await after();
  expect(text()).toContain("That is not a .minipkg file.");
  await pick(new File(["not a zip"], "notes.minipkg"));
  await says("This is not a valid .minipkg archive.");
  act(() => go().click());
  expect(onInstall).not.toHaveBeenCalled();
});

it("Continue with nothing chosen says what to do", () => {
  act(() => go().click());
  expect(text()).toContain("Choose a .minipkg file first.");
});

it("shows the dropped package's name and size, and drops the line once the path is typed over (LIB-05)", async () => {
  const file = new File([new Uint8Array(2048)], "notes-1.0.0.minipkg");
  await drop("drop", { "text/uri-list": "file:///Users/me/Builds/notes-1.0.0.minipkg" }, [file]);
  const line = () => root.ownerDocument.querySelector('[data-testid="pkg-picked"]');
  expect(line()?.textContent).toBe("notes-1.0.0.minipkg · 2.0 KB");
  act(() => { pathField().value = "/Users/me/other.minipkg"; pathField().dispatchEvent(new Event("input", { bubbles: true })); });
  expect(line()).toBeNull();
});

it("a newer choice wins over a file that is still being read", async () => {
  const slow = slowFile("earlier.minipkg");
  await drop("drop", {}, [slow.file]);
  expect(slow.arrayBuffer).toHaveBeenCalledTimes(1);
  await drop("drop", { "text/uri-list": "file:///fixture/current.minipkg" });
  slow.finish(); await after();
  expect(text()).toContain("Ready to install current.minipkg.");
  act(() => go().click());
  expect(onInstall).toHaveBeenCalledExactlyOnceWith({ kind: "file", path: "/fixture/current.minipkg" }, "current");
});

it("does not continue the previous package while the next one is being read", async () => {
  await drop("drop", { "text/uri-list": "file:///fixture/previous.minipkg" });
  const slow = slowFile("replacement.minipkg");
  await act(async () => { dispatchDrop("drop", {}, [slow.file]); go().click(); pathField().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  expect(go().disabled).toBe(true);
  expect(onInstall).not.toHaveBeenCalled();
  expect(text()).not.toContain("Ready to install previous.minipkg.");
  slow.finish(); await says("Ready to install Team lunch.");
  act(() => go().click());
  expect(onInstall).toHaveBeenCalledExactlyOnceWith({ kind: "bytes", base64: slow.base64 }, "Team lunch");
});
