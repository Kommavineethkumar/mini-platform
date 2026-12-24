/** @vitest-environment happy-dom */
// A file from the phone goes as it is, in parts when it is large, and then where the person says: a note, another folder, or back out.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { pictureRow } from "../../notes/src/pictures/model";
import { MOST_BASE64, PICTURE_KEEP } from "../src/photo";
import type { RemoteAppDescriptor, RemoteCommandResult } from "../src/protocol";
import { FILE_KEEP, FILE_MOST, PART_BYTES, fileName, foldersIn, noteWith, sendFile, tooBig, type Call } from "../src/sendfile";
import { LiveOutput } from "../src/ui/LiveOutput";
import type { RemoteCtl } from "../src/ui/state";
import { app, snapshot } from "./fixtures";

const one = (id: string, sideEffect = "local") => ({ id, title: id, sideEffect, handler: "worker", input: {} }) as RemoteAppDescriptor["actions"][number];
const FILES = app({ id: "dev.mini.files", name: "Files", actions: [PICTURE_KEEP, FILE_KEEP, "files.list.v1", "files.move.v1", "files.trash.v1", "files.write.many.undo.v1"].map((id) => one(id)) });
const NOTES = app({ id: "dev.mini.notes", name: "Notes", actions: [one("notes.create.v1"), one("notes.delete.v1", "destructive")] });

describe("a file on its way", () => {
  it("goes in parts, each whole and small enough for a command, and says how far it is", async () => {
    expect(PART_BYTES % 3).toBe(0);
    expect(Math.ceil(PART_BYTES / 3) * 4).toBeLessThanOrEqual(MOST_BASE64);
    const bytes = new Uint8Array(PART_BYTES * 2 + 5).map((_, i) => i % 251), calls: Call[] = [], far: number[] = [];
    const r = await sendFile(new File([bytes], "scan.pdf"), async (c) => {
      calls.push(c);
      return { ok: true, output: c.input.more ? { id: "many_1", part: ".saving-1" } : { id: "many_1", path: "From your phone/scan.pdf", name: "scan.pdf", undo: { action: "files.write.many.undo.v1", input: { id: "many_1" } } } };
    }, { progress: (x) => far.push(x) });
    expect(calls.map((c) => ({ ...c.input, data: undefined }))).toEqual([
      { folder: "From your phone", name: "scan.pdf", more: true, data: undefined }, { id: "many_1", name: "scan.pdf", part: ".saving-1", more: true, data: undefined }, { id: "many_1", name: "scan.pdf", part: ".saving-1", data: undefined },
    ]);
    const got = Buffer.concat(calls.map((c) => Buffer.from(String(c.input.data), "base64")));
    expect(got.equals(Buffer.from(bytes))).toBe(true);
    expect(far).toHaveLength(2);
    expect(r).toMatchObject({ save: "many_1", path: "From your phone/scan.pdf", undo: { action: "files.write.many.undo.v1" } });
  });
  it("lets go of what is half there when it stops, and gives the computer's reason", async () => {
    const calls: Call[] = [];
    await expect(sendFile(new File([new Uint8Array(PART_BYTES + 1)], "a.bin"), async (c) => {
      calls.push(c);
      return calls.length === 1 ? { ok: true, output: { id: "many_1", part: ".saving-1" } } : { ok: false, error: { code: "x", message: "Disk full." } };
    })).rejects.toThrow("Disk full.");
    expect(calls.at(-1)?.input).toEqual({ id: "many_1", part: ".saving-1", drop: true });
  });
  it("says before it starts what is too large, for this way in", () => {
    expect(tooBig(FILE_MOST + 1, "direct")).toMatch(/^That file is 50 MB\. At most 50 MB/);
    expect(tooBig(5_000_000, "direct")).toBe("");
    expect(tooBig(5_000_000, "relay")).toMatch(/pair this phone on the same network/);
    expect(tooBig(1000, "relay")).toBe("");
    expect(tooBig(0, "direct")).toBe("That file is empty.");
  });
  it("gives it a name any computer can hold", () => {
    expect(fileName("Receipt: 12/24?.pdf")).toBe("Receipt 12 24 .pdf");
    expect(fileName("..hidden")).toBe("hidden");
    expect(fileName("inv\u202Efdp.exe")).toBe("inv fdp.exe");
    expect(fileName("///")).toBe("File");
    expect(fileName(`${"a".repeat(200)}.pdf`)).toMatch(/^a{116}\.pdf$/);
  });
});

describe("where it goes next", () => {
  it("a note names pictures the way Notes reads them back", () => {
    const text = String(noteWith(["Pictures/Phone photo 2026-12-24 16.05 (2).jpg", "Pictures/b.png"], new Date(2026, 11, 24)).input.text);
    const lines = text.split("\n");
    expect(lines[0]).toMatch(/^Photos from my phone, /);
    expect(lines.slice(2, 4).flatMap((l) => pictureRow(l) ?? []).map((p) => p.path)).toEqual(["Pictures/Phone photo 2026-12-24 16.05 (2).jpg", "Pictures/b.png"]);
  });
  it("lists folders a person can see, but not the one it is in", () => {
    const dir = (path: string, over = {}) => ({ path, name: path, kind: "dir", ...over });
    expect(foldersIn({ entries: [dir("Taxes"), dir("Pictures"), dir(".git", { hidden: true }), dir("Keys", { blocked: true }), { path: "a.txt", name: "a.txt", kind: "file" }, dir("House"), null] }, "Pictures")).toEqual([{ path: "House", name: "House" }, { path: "Taxes", name: "Taxes" }]);
    expect(foldersIn("x", "")).toEqual([]);
  });
});

const roots: HTMLElement[] = [];
afterEach(() => { for (const r of roots.splice(0)) { render(null, r); r.remove(); } });
function phone(answer: (cmd: { action?: string; input?: Record<string, unknown> }) => RemoteCommandResult, apps = [FILES, NOTES]) {
  const send = vi.fn(async (cmd: never) => answer(cmd));
  const ctl = { via: "direct", snapshot: snapshot({ apps }), send, haptic: vi.fn(), source: {}, commandLifecycle: "" } as unknown as RemoteCtl;
  const root = document.createElement("div");
  document.body.append(root); roots.push(root);
  act(() => { render(<LiveOutput ctl={ctl} />, root); });
  const pick = async (n: number, files: File[]) => {
    const input = [...root.querySelectorAll<HTMLInputElement>('input[type="file"]')][n]!;
    Object.defineProperty(input, "files", { value: files, configurable: true });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); await new Promise((r) => setTimeout(r, 60)); });
  };
  const button = (text: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
  const press = async (text: string) => { await act(async () => { button(text)!.click(); await new Promise((r) => setTimeout(r, 10)); }); };
  return { root, send, pick, button, press, said: () => root.querySelector('.photo-said [role="status"]')?.textContent, ran: () => send.mock.calls.map((c) => c[0] as unknown as { action: string; input: Record<string, unknown> }) };
}
const PNG = () => new File([new Uint8Array([137, 80, 78, 71])], "a.png", { type: "image/png" });

describe("on the phone", () => {
  it("a photo goes into a new note, and Undo takes the note away and leaves the photo", async () => {
    const p = phone((c) => (c.action === PICTURE_KEEP ? { ok: true, output: { path: "Pictures/Phone photo.png", name: "Phone photo.png" } } : c.action === "notes.create.v1" ? { ok: true, output: { id: "n1", undo: { action: "notes.delete.v1", input: { id: "n1" } } } } : { ok: true, output: {} }));
    await p.pick(0, [PNG()]);
    await p.press("Put in a note");
    expect(p.ran().at(-1)?.input.text).toContain("](Pictures/Phone%20photo.png)");
    expect(p.said()).toContain("A new note names it.");
    await p.press("Undo");
    expect(p.ran().at(-1)).toMatchObject({ action: "notes.delete.v1", input: { id: "n1" } });
    expect(p.said()).toBe("Taken back.");
  });
  it("a file goes to its own folder, and from there to the one that is picked", async () => {
    const p = phone((c) => (c.action === FILE_KEEP ? { ok: true, output: { id: "many_1", path: "From your phone/receipt.pdf", name: "receipt.pdf", undo: { action: "files.write.many.undo.v1", input: { id: "many_1" } } } }
      : c.action === "files.list.v1" ? { ok: true, output: { entries: [{ path: "Taxes", name: "Taxes", kind: "dir" }] } }
      : { ok: true, output: { path: "Taxes/receipt.pdf", undo: { action: "files.move.v1", input: { path: "Taxes/receipt.pdf", to: "From your phone" } } } }));
    await p.pick(1, [new File(["%PDF"], "receipt.pdf", { type: "application/pdf" })]);
    expect(p.said()).toBe("It is in “From your phone” on your computer.");
    expect(p.button("Put in a note")).toBeUndefined();
    await p.press("Move to…");
    await p.press("Taxes");
    expect(p.ran().at(-1)).toMatchObject({ action: "files.move.v1", input: { path: "From your phone/receipt.pdf", to: "Taxes" } });
    expect(p.said()).toBe("It is in “Taxes” now.");
    await p.press("Undo");
    expect(p.ran().at(-1)).toMatchObject({ action: "files.move.v1", input: { to: "From your phone" } });
  });
  it("offers a file only where Files takes one", () => {
    const old = phone(() => ({ ok: true }), [{ ...FILES, actions: FILES.actions.filter((a) => a.id !== FILE_KEEP) }, NOTES]);
    expect(old.button("Photo")).toBeTruthy();
    expect(old.button("File")).toBeUndefined();
  });
});
