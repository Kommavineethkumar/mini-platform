// @vitest-environment happy-dom
// Files carried over from Files onto a chat (src/ui/fileDrop.ts): each goes through the same read as a file picked by its path, waits
// on the message, and is never sent. The view says it takes files only while a message box can be written in.
import { afterEach, expect, it, vi } from "vitest";
import type { MiniFiles } from "@mini/sdk";
import type { CarriedFile, TakeFiles } from "@mini/sdk/fileDrop";
import { attachFiles, FILES_TAKEN, watchFileDrops, type FileDropController } from "../src/ui/fileDrop";

type Src = ReturnType<FileDropController["attachSources"]>[number];
const FILE = { kind: "file", label: "File", action: "files.read.v1", needsPath: true } as unknown as Src, PDF = { kind: "file", label: "PDF in Reader", action: "reader.text.v1", openPdf: true } as unknown as Src;
const BUDGET: CarriedFile = { path: "Reports/budget.csv", name: "budget.csv", kind: "file" }, PAPER: CarriedFile = { path: "a.pdf", name: "a.pdf", kind: "file" };
function make(sources: Src[] = [PDF, FILE]) {
  const subs = new Set<() => void>(), attach = vi.fn(async () => {}), send = vi.fn();
  const c = { subscribe: (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn); }; }, attachSources: () => sources, attach, send };
  return { c, attach, send, change: () => { for (const s of subs) s(); } };
}
const compose = (attrs = "") => { document.body.innerHTML = `<div data-mini-region="composer"><textarea ${attrs}></textarea></div>`; };
const later = () => new Promise((r) => setTimeout(r, 5));
afterEach(() => { document.body.innerHTML = ""; });

it("reads each file by its path, with the source a typed path uses, and sends nothing", () => {
  compose();
  const m = make();
  expect(attachFiles(m.c, [BUDGET, PAPER])).toEqual({ ok: true });
  expect(m.attach.mock.calls).toEqual([[FILE, "Reports/budget.csv"], [FILE, "a.pdf"]]);
  expect(m.send).not.toHaveBeenCalled();
  expect(document.activeElement?.tagName).toBe("TEXTAREA");
});
it("says why not, in words, and reads nothing then", () => {
  const m = make();
  expect(attachFiles(m.c, [BUDGET])).toEqual({ ok: false, reason: "Open a chat first, then attach the file." });
  compose("readonly");
  expect(attachFiles(m.c, [BUDGET, PAPER])).toEqual({ ok: false, reason: "This chat cannot be written in now, so the files were not attached." });
  compose();
  expect(attachFiles(make([PDF]).c, [BUDGET])).toEqual({ ok: false, reason: "The Agent cannot read files in this workspace. Turn on Files in the Library, then try again." });
  expect(m.attach).not.toHaveBeenCalled();
});
it("takes files, but no pictures or folders, while a message box is on screen", async () => {
  const m = make(), now: (TakeFiles | null)[] = [];
  const api = { take: (how: TakeFiles) => { now.push(how); return () => { now.push(null); }; } } as unknown as MiniFiles;
  const stop = watchFileDrops(m.c, api);
  await later();
  expect(now).toEqual([]);
  compose();
  m.change(); m.change();
  await later();
  expect(now).toHaveLength(1);
  expect(now[0]).toMatchObject({ says: "message", accept: ["file"] });
  expect(FILES_TAKEN).toEqual(["file"]);
  expect(now[0]?.onFiles({ files: [BUDGET] })).toEqual({ ok: true });
  compose("disabled");
  m.change();
  await later();
  expect(now).toHaveLength(2);
  expect(now[1]).toBeNull();
  stop();
  expect(watchFileDrops(m.c, undefined)).toBeTypeOf("function");
});
