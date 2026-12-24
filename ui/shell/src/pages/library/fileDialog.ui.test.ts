// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { FileDialog } from "./FileDialog";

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
  expect(onInstall).toHaveBeenCalledWith("/Users/me/Builds/notes-1.0.0.minipkg");
});

it("explains a dropped file that is not a package", async () => {
  await drop("drop", { "text/uri-list": "file:///Users/me/notes.zip" });
  expect(root.ownerDocument.body.textContent).toContain("The file should end in .minipkg.");
});

it("asks for the location of a file the engine gave without a path", async () => {
  vi.stubGlobal("navigator", { platform: "Win32", userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", maxTouchPoints: 0 });
  const file = new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], "notes.minipkg");
  await drop("drop", {}, [file]);
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  expect(root.ownerDocument.body.textContent).toContain("Mini got notes.minipkg but not where it is on disk. Drag it from File Explorer, or paste its full path.");
  vi.unstubAllGlobals();
});

it("shows the dropped package's name and size, and drops the line once the path is typed over (LIB-05)", async () => {
  const file = new File([new Uint8Array(2048)], "notes-1.0.0.minipkg");
  await drop("drop", { "text/uri-list": "file:///Users/me/Builds/notes-1.0.0.minipkg" }, [file]);
  const line = () => root.ownerDocument.querySelector('[data-testid="pkg-picked"]');
  expect(line()?.textContent).toBe("notes-1.0.0.minipkg · 2.0 KB");
  act(() => { pathField().value = "/Users/me/other.minipkg"; pathField().dispatchEvent(new Event("input", { bubbles: true })); });
  expect(line()).toBeNull();
});

it("does not replace a newer package selection with a delayed drop error", async () => {
  let finish = (): void => {};
  const read = vi.spyOn(FileReader.prototype, "readAsArrayBuffer").mockImplementation(function (this: FileReader) {
    finish = () => {
      Object.defineProperty(this, "result", { value: new Uint8Array([0x50, 0x4b, 0x03, 0x04]).buffer });
      this.dispatchEvent(new Event("load"));
    };
  });
  try {
    await drop("drop", {}, [new File(["fixture"], "earlier.minipkg")]);
    expect(read).toHaveBeenCalledTimes(1);
    await drop("drop", { "text/uri-list": "file:///fixture/current.minipkg" });
    expect(pathField().value).toBe("/fixture/current.minipkg");
    await act(async () => finish());
    expect(root.ownerDocument.body.textContent).not.toContain("Mini got earlier.minipkg");
    expect(root.ownerDocument.body.textContent).toContain("Ready to install current.minipkg.");
    const go = [...root.ownerDocument.querySelectorAll("button")].find(b => b.textContent === "Continue");
    if (!go) throw new Error("Missing install review action");
    await act(() => go.click());
    expect(onInstall).toHaveBeenCalledExactlyOnceWith("/fixture/current.minipkg");
  } finally {
    read.mockRestore();
  }
});

it.each(["being checked", "missing a path"] as const)("does not continue the previous package while the replacement is %s", async state => {
  const previous = "/fixture/previous.minipkg", next = "/fixture/next.minipkg";
  const go = () => [...root.ownerDocument.querySelectorAll("button")].find(b => b.textContent === "Continue")!;
  const enter = () => pathField().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  let finish = () => {};
  const complete = () => { const read = finish; finish = () => {}; read(); };
  const fileRead = vi.spyOn(FileReader.prototype, "readAsArrayBuffer").mockImplementation(function (this: FileReader) {
    finish = () => {
      Object.defineProperty(this, "result", { value: new Uint8Array([0x50, 0x4b, 0x03, 0x04]).buffer });
      this.dispatchEvent(new Event("load"));
    };
  });
  try {
    await drop("drop", { "text/uri-list": `file://${previous}` });
    expect(pathField().value).toBe(previous);
    expect(root.ownerDocument.body.textContent).toContain("Ready to install previous.minipkg.");
    const file = new File(["fixture"], "replacement.minipkg");
    if (state === "being checked") {
      const oldContinue = go();
      await act(() => { dispatchDrop("drop", {}, [file]); oldContinue.click(); enter(); });
    } else {
      await drop("drop", {}, [file]);
      await act(async () => { complete(); });
      await act(() => { go().click(); enter(); });
    }
    expect(fileRead).toHaveBeenCalledTimes(1);
    expect(onInstall).not.toHaveBeenCalled();
    expect(go().disabled).toBe(true);
    expect(pathField().value).toBe(previous);
    expect(root.ownerDocument.body.textContent).not.toContain("Ready to install previous.minipkg.");

    await act(async () => { complete(); });
    expect(root.ownerDocument.body.textContent).toContain("Mini got replacement.minipkg but not where it is on disk.");
    expect(go().disabled).toBe(true);
    expect(pathField().value).toBe(previous);
    if (state === "being checked") {
      await act(() => {
        pathField().value = next;
        pathField().dispatchEvent(new Event("input", { bubbles: true }));
        enter();
      });
    } else {
      await drop("drop", { "text/uri-list": `file://${next}` });
      await act(() => go().click());
    }
    expect(onInstall).toHaveBeenCalledExactlyOnceWith(next);
  } finally {
    await act(async () => { complete(); });
    fileRead.mockRestore();
  }
});
