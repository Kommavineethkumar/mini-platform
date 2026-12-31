/** @vitest-environment happy-dom */
// A photo from the phone lands in Pictures on the computer, and the phone says what happened to it.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { MOST_BASE64, PHOTOS_MAX, PICTURE_KEEP, STEPS, base64Length, fitWithin, photoName, photoProblem, photosSaid, readyPhoto } from "../src/photo";
import { emptySnapshot } from "../src/model";
import type { RemoteAppDescriptor, RemoteCommandResult } from "../src/protocol";
import { LiveOutput } from "../src/ui/LiveOutput";
import type { RemoteCtl } from "../src/ui/state";
import { app } from "./fixtures";

const FILES: RemoteAppDescriptor = app({ id: "dev.mini.files", name: "Files", actions: [{ id: PICTURE_KEEP, title: "Keep a picture", sideEffect: "local", handler: "worker", input: {} }] });
const PNG = () => new File([new Uint8Array([137, 80, 78, 71])], "a.png", { type: "image/png" });

const roots: HTMLElement[] = [];
afterEach(() => { for (const r of roots.splice(0)) { render(null, r); r.remove(); } });
function phone(answer: (cmd: { op: string; input?: Record<string, unknown> }) => RemoteCommandResult, over: Record<string, unknown> = {}) {
  const send = vi.fn(async (cmd: never) => answer(cmd));
  const ctl = { via: "direct", snapshot: { ...emptySnapshot(), apps: [FILES] }, send, haptic: vi.fn(), source: {}, commandLifecycle: "", ...over } as unknown as RemoteCtl;
  const root = document.createElement("div");
  document.body.append(root); roots.push(root);
  act(() => { render(<LiveOutput ctl={ctl} />, root); });
  const pick = async (files: File[]) => {
    const input = root.querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) throw new Error("no file input");
    Object.defineProperty(input, "files", { value: files, configurable: true });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); await new Promise((r) => setTimeout(r, 40)); });
  };
  const said = () => root.querySelector('.photo-said [role="status"]')?.textContent;
  return { root, send, pick, said };
}
const button = (root: HTMLElement, text: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);

describe("a photo from the phone", () => {
  it("is kept by Files, and can be shown on the computer", async () => {
    const p = phone(() => ({ ok: true, output: { path: "Pictures/Phone photo.png", name: "Phone photo.png", bytes: 4 } }));
    expect(button(p.root, "Photo")).toBeTruthy();
    await p.pick([PNG()]);
    expect(p.send).toHaveBeenCalledWith({ op: "invoke_action", action: PICTURE_KEEP, input: { name: expect.stringMatching(/^Phone photo \d{4}-\d\d-\d\d \d\d\.\d\d$/), mediaType: "image/png", data: "iVBORw==" } }, "photo");
    expect(p.said()).toBe("It is in Pictures on your computer.");
    await act(async () => { button(p.root, "Show it on the computer")?.click(); });
    expect(p.send).toHaveBeenLastCalledWith({ op: "focus_app", appId: "dev.mini.files", viewId: "main", openIfClosed: true, params: { path: "Pictures/Phone photo.png" } }, "photo:show");
  });

  it("counts those that went and those that did not", async () => {
    let n = 0;
    const p = phone(() => (n++ === 1 ? { ok: false, error: { code: "x", message: "Disk full." } } : { ok: true, output: { path: "Pictures/x.png" } }));
    await p.pick([PNG(), PNG(), PNG()]);
    expect(p.said()).toBe("2 photos are in Pictures on your computer. 1 photo did not go through.");
  });

  it("gives the computer's reason when none went, and offers nothing to show", async () => {
    const p = phone(() => ({ ok: false, error: { code: "x", message: "Disk full." } }));
    await p.pick([PNG()]);
    expect(p.said()).toBe("Disk full.");
    expect(button(p.root, "Try again")).toBeTruthy();
    expect(button(p.root, "Show it on the computer")).toBeUndefined();
  });

  it("the connection goes in the middle of several: it stops at once, says which may be there, and the rest go with one press", async () => {
    let n = 0;
    const p = phone(() => (n++ === 1 ? { ok: false, error: { code: "timeout", message: "The connection broke off before your computer answered. It may have done it, so look there before you try again." } } : { ok: true, output: { path: "Pictures/x.png" } }));
    await p.pick([PNG(), PNG(), PNG(), PNG()]);
    expect(p.send).toHaveBeenCalledTimes(2);
    expect(p.said()).toBe("It is in Pictures on your computer. No answer came for photo 2, so look for it there before you send the rest.");
    await act(async () => { button(p.root, "Send the rest")?.click(); await new Promise((r) => setTimeout(r, 40)); });
    const names = p.send.mock.calls.map(([c]) => (c as { input: { name: string } }).input.name.slice(-3));
    expect(names).toEqual(["(1)", "(2)", "(2)", "(3)", "(4)"]);
    expect(p.said()).toBe("3 photos are in Pictures on your computer.");
    expect(button(p.root, "Send the rest")).toBeUndefined();
  });

  it("one that waits for a yes does not lose the others", async () => {
    let n = 0;
    const p = phone(() => (n++ === 1 ? { ok: true, status: "pending" } : { ok: true, output: { path: "Pictures/x.png" } }));
    await p.pick([PNG(), PNG(), PNG()]);
    expect(p.said()).toBe("It is in Pictures on your computer. One waits for a yes on your computer. Send the rest after that.");
    expect(button(p.root, "Send the rest")).toBeTruthy();
  });

  it("is not offered on the computer itself, or where Files is not there to keep it", () => {
    const ok = () => ({ ok: true });
    expect(button(phone(ok, { via: "mini" }).root, "Photo")).toBeUndefined();
    expect(button(phone(ok, { snapshot: { ...emptySnapshot(), apps: [{ ...FILES, actions: [{ ...FILES.actions[0], id: "files.list.v1" }] }] } }).root, "Photo")).toBeUndefined();
  });
});

describe("the size a photo goes at", () => {
  it("fits a command: a small one goes as it is, each step draws smaller", async () => {
    expect(await readyPhoto(PNG())).toEqual({ mediaType: "image/png", data: "iVBORw==", smaller: false });
    expect(base64Length(4)).toBe(8);
    expect(MOST_BASE64).toBeLessThan(1 << 20);
    expect(fitWithin(4032, 3024, 2048)).toEqual([2048, 1536]);
    expect(fitWithin(300, 200, 2048)).toEqual([300, 200]);
    for (let i = 1; i < STEPS.length; i++) expect(STEPS[i][0] * STEPS[i][1]).toBeLessThan(STEPS[i - 1][0] * STEPS[i - 1][1]);
  });

  it("says why a picture this phone cannot open did not go", async () => {
    vi.stubGlobal("createImageBitmap", async () => { throw new Error("nope"); });
    await expect(readyPhoto(new File(["x"], "a.tiff", { type: "image/tiff" }))).rejects.toThrow("This phone could not open that picture.");
    vi.unstubAllGlobals();
  });

  it("names and counts in plain words", () => {
    const at = new Date(2026, 2, 1, 9, 5);
    expect(photoName(at, 0, 1)).toBe("Phone photo 2026-03-01 09.05");
    expect(photoName(at, 1, 3)).toBe("Phone photo 2026-03-01 09.05 (2)");
    expect(photosSaid(1, 0, true)).toBe("It is in Pictures on your computer, made smaller to send.");
    expect(photoProblem("no folder is available for this app (the workspace has no folder, or the granted folders do not exist)")).toMatch(/^This workspace has no folder on your computer/);
    expect(photoProblem("Disk full.")).toBe("Disk full.");
    expect(photosSaid(0, 2, false)).toBe("The photo did not go through. Try again.");
    expect(PHOTOS_MAX).toBeGreaterThan(9);
  });
});
