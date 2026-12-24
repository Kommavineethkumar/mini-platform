// @vitest-environment happy-dom
// The bar knows the pane, Undo shows what it would put back in the Editor (CONTRACT § 5, "A dry run in the pane", and "Undo
// from the bar"): when the person arrows onto the bar's "Undo Write a workspace file" row over the Editor, the view reads the
// copy the Editor keeps for that undo from its own storage, draws the lines putting the file back would change, and redraws
// once a read that was not in yet comes in. It reads only; nothing is written, stored, sent or put back for it.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

type Handler = (req: { action: string; input: Record<string, string | number | boolean> }) => { label?: string; end: () => void } | null;
const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn(), send: vi.fn() }));
const kv = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), delete: vi.fn(), compareExchange: vi.fn() }));
const listeners = vi.hoisted(() => new Map<string, (data: unknown) => void>());
const bar = vi.hoisted(() => ({ handler: null as null | Handler, off: vi.fn() }));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  settings: {}, fs: mocks, kv, intents: { send: mocks.send }, context: { workspace: "ws-a" }, view: {}, handle: () => () => {},
  ui: { setTitle: () => {}, toast: () => {} },
  on: (event: string, cb: (data: unknown) => void) => { listeners.set(event, cb); return () => { listeners.delete(event); }; },
  bar: { onPreview: (h: Handler) => { bar.handler = h; return () => { bar.off(); if (bar.handler === h) bar.handler = null; }; } },
} }));

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

const { App } = await import("../src/App");
const { textHash, undoKey, UNDO_ACTION } = await import("../src/undo");
const BEFORE = "// util\nexport function total(items) {\n  let sum = 0;\n  return sum;\n}\n";
const WRITTEN = BEFORE.replace("let sum = 0;", "let sum = 1;");
const HINT = { id: "uw_1", path: "util.ts", writtenHash: textHash(WRITTEN) };
let root: HTMLDivElement;
let disk: Record<string, string>;
let stored: Record<string, unknown>;
/** What opening writes (the tabs, the place in the file, a while after) is written. */
const settled = async () => { for (let was = "", now = "…"; now !== was; now = JSON.stringify(writes())) { was = now; await act(async () => { await new Promise((r) => setTimeout(r, 1_600)); }); } };
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const keep = (...ids: string[]) => {
  stored[undoKey("ws-a")] = { v: 1, kept: ids.map((id) => ({ id, path: "util.ts", before: BEFORE, writtenHash: textHash(WRITTEN), at: Date.now() - 30_000 })) };
};

beforeEach(async () => {
  listeners.clear(); vi.clearAllMocks(); bar.handler = null; localStorage.clear();
  disk = { "util.ts": WRITTEN };
  stored = {};
  kv.get.mockImplementation(async (key: string) => stored[key]);
  mocks.list.mockImplementation(async () => Object.keys(disk).map((name) => ({ name, kind: "file", size: 1, mtime: 1 })));
  mocks.stat.mockImplementation(async (p: string) => {
    const f = disk[p.split("/").pop() ?? ""];
    if (f === undefined) throw Object.assign(new Error("not found"), { code: "not_found" });
    return { kind: "file", size: f.length, mtime: 1 };
  });
  mocks.read.mockImplementation(async (p: string) => disk[p.split("/").pop() ?? ""] ?? "");
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

const start = async () => {
  await act(async () => { render(<App />, root); }); await flush();
  await act(async () => { listeners.get("command")?.({ name: "view.params", args: { params: { path: "util.ts" } } }); }); await flush();
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy());
};
const ask = async (action: string, input: Record<string, string | number | boolean>) => {
  let out: ReturnType<Handler> = null;
  await act(async () => { out = bar.handler?.({ action, input }) ?? null; });
  return out as ReturnType<Handler>;
};
const strip = () => root.querySelector(".bar-dry");
const writes = () => ({ fs: mocks.write.mock.calls.length, set: kv.set.mock.calls.length, del: kv.delete.mock.calls.length, cas: kv.compareExchange.mock.calls.length, send: mocks.send.mock.calls.length });

it("draws what Undo would put back from the copy the Editor keeps, and changes nothing", async () => {
  keep("uw_1");
  await start(); await settled();
  const before = writes();
  const drawn = await ask(UNDO_ACTION, HINT);
  expect(drawn?.label).toBe("“util.ts” would go back as it was before the write: 1 line added, 1 taken away");
  expect(strip()?.getAttribute("data-dry")).toBe("undo");
  expect(strip()?.textContent).toContain("“util.ts” would go back as it was. Nothing has run yet.");
  expect([...root.querySelectorAll(".bar-dry-line")].map((l) => l.textContent)).toEqual(["−  let sum = 1;", "+  let sum = 0;"]);
  expect(strip()?.textContent).toContain("checks the file again when you press Undo");
  expect(strip()?.querySelector("button, a, input, [tabindex]")).toBeNull();
  expect(root.querySelector(".tab.dry-mark")?.getAttribute("title")).toBe("util.ts");
  await flush();
  expect(strip()?.textContent).toContain("would go back as it was");
  await act(async () => { drawn?.end(); });
  expect(strip()).toBeNull();
  expect(writes()).toEqual(before);
  expect(disk["util.ts"]).toBe(WRITTEN);
  expect(root.querySelector(".cm-content")?.textContent).toContain("let sum = 1;");
});

it("draws at once from what it read last, then redraws once the copy it had not read yet comes in", async () => {
  await start();
  keep("uw_1"); // written after the view last read its copies, as a write the person just ran from the bar is
  const drawn = await ask(UNDO_ACTION, HINT);
  expect(drawn?.label).toBe("Undo would put “util.ts” back if the Editor still keeps that text and the file holds what the write left");
  await flush();
  expect(strip()?.textContent).toContain("“util.ts” would go back as it was. Nothing has run yet.");
  expect(root.querySelectorAll(".bar-dry-line")).toHaveLength(2);
  await act(async () => { drawn?.end(); });
  expect(strip()).toBeNull();
});

it("says the file would be left alone once the copy is gone or the file changed since", async () => {
  keep("uw_1");
  await start();
  delete stored[undoKey("ws-a")]; // put back from elsewhere, or past its 10 minutes
  await ask(UNDO_ACTION, HINT);
  await flush();
  expect(strip()?.textContent).toContain("The Editor no longer keeps that text. Nothing has run yet.");
  expect(root.querySelectorAll(".bar-dry-line")).toHaveLength(0);

  keep("uw_2");
  await ask(UNDO_ACTION, { ...HINT, id: "uw_2", writtenHash: textHash("not what is in the file") });
  await flush();
  expect(strip()?.textContent).toContain("The Editor no longer keeps that text");
  stored[undoKey("ws-a")] = { v: 1, kept: [{ id: "uw_3", path: "util.ts", before: BEFORE, writtenHash: textHash("an older write"), at: Date.now() - 1_000 }] };
  await ask(UNDO_ACTION, { ...HINT, id: "uw_3", writtenHash: textHash("an older write") });
  await flush();
  expect(strip()?.textContent).toContain("“util.ts” changed since the write. Nothing has run yet.");
  expect(strip()?.textContent).toContain("Undo would leave it as it is and change nothing");
  expect(mocks.write).not.toHaveBeenCalled();
});

it("reads the copies again shortly after a write's dry run ends, so the Undo row it leaves is known", async () => {
  await start();
  const write = await ask("editor.write.v1", { path: "util.ts", content: "x\n" });
  const reads = () => kv.get.mock.calls.filter(([k]) => k === undoKey("ws-a")).length;
  const n = reads();
  await act(async () => { write?.end(); });
  keep("uw_1");
  await act(async () => { await new Promise((r) => setTimeout(r, 900)); });
  expect(reads()).toBe(n + 1);
  const drawn = await ask(UNDO_ACTION, HINT);
  expect(drawn?.label).toBe("“util.ts” would go back as it was before the write: 1 line added, 1 taken away");
});
