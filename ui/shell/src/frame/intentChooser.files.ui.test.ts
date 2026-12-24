// @vitest-environment happy-dom
// Files, folders and terminals another app asks for (`open.file`, `show.file`, `open.terminal`). The host is told which file it
// is, so only apps that can open it count: one opens at once, two are asked about, and "Always use this" is kept per kind of file.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WORKSPACE } from "@mini/kit/src/workspacePath";
import type { IntentHandler } from "@mini/types";
import type { FrameCtx } from "./bridge";

const settings = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return {
    ...m,
    api: {
      ...m.api,
      coreSettings: vi.fn(async () => settings.value),
      saveCoreSettings: vi.fn(async (patch: Record<string, unknown>) => { settings.value = { ...settings.value, ...patch }; return {}; }),
    },
  };
});
const { IntentChooser, intentAsk, onIntentSend } = await import("./IntentChooser");

const reply = vi.fn();
const notes = { appId: "dev.mini.notes", itemId: "n1", win: { postMessage: reply } } as unknown as FrameCtx;
const app = (id: string, appName: string, intent: string, extra: Partial<IntentHandler> = {}): IntentHandler => ({ id: `dev.mini.${id}/view:main`, appId: `dev.mini.${id}`, appName, title: `Open in ${appName}`, intent, kind: "view", icon: "/i.svg", ...extra });
const reader = app("reader", "Reader", "open.file", { types: ["application/pdf"], extensions: ["pdf"] });
const editor = app("editor", "Editor", "open.file", { types: ["text/*", "application/json"], extensions: ["ts"] });
const other = app("codepad", "Codepad", "open.file", { types: ["text/*"], extensions: ["ts", "pdf"] });
const files = app("files", "Files", "show.file"), terminal = app("terminal", "Terminal", "open.terminal");
const asked: Record<string, string>[] = [];
let installed: IntentHandler[] = [];
const delivered: { handler: string; data: unknown }[] = [];
const root = document.createElement("div");

beforeEach(() => {
  settings.value = {};
  delivered.length = 0;
  asked.length = 0;
  reply.mockClear();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === "GET" && url.includes("/api/v1/intents?")) {
      const q = new URL(url, "http://mini.test").searchParams;
      asked.push(Object.fromEntries(q));
      // As the host: a handler that names file types or endings takes only those (crates/mini-host intents.rs `accepts`).
      const ext = q.get("path")?.split(".").pop() ?? "", type = q.get("mime") ?? "";
      return { ok: true, json: async () => ({ handlers: installed.filter((x) => x.intent === q.get("intent") && (!(x.types || x.extensions) || (!q.get("path") && !type) || x.extensions?.includes(ext) || x.types?.some((t) => t === type || (t.endsWith("/*") && type.startsWith(t.slice(0, -1)))))) }) };
    }
    if (init.method === "POST" && url.endsWith("/api/v1/intents/deliver")) {
      const b = JSON.parse(String(init.body));
      delivered.push({ handler: b.handler, data: b.data });
      return { ok: true, json: async () => ({ ok: true, status: "opened" }) };
    }
    throw new Error(`Unexpected fixture request to ${url}`);
  }));
  document.body.append(root);
  act(() => render(h(IntentChooser, {}), root));
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  intentAsk.value = null;
  vi.unstubAllGlobals();
});

const send = (id: string, intent: string, data: Record<string, unknown>) => onIntentSend(notes, { id, intent, choose: false, data });

it("opens code in the Editor and a PDF in Reader at once, and tells the host which file it is", async () => {
  installed = [editor, reader];
  await send("r1", "open.file", { path: "/w/src/a.ts", page: { line: 3 } });
  await send("r2", "open.file", { path: "/w/Makefile", mime: "text/plain" });
  await send("r3", "open.file", { path: "/w/a.pdf", mime: "application/pdf" });
  expect(intentAsk.value).toBeNull();
  expect(delivered.map((d) => d.handler)).toEqual([editor.id, editor.id, reader.id]);
  expect(delivered[0]?.data).toEqual({ path: "/w/src/a.ts", page: { line: 3 } });
  expect(asked[0]).toMatchObject({ intent: "open.file", path: "/w/src/a.ts" });
  expect(asked[1]).toMatchObject({ path: "/w/Makefile", mime: "text/plain" });
});

it("shows a file in Files and opens a terminal at once", async () => {
  installed = [files, terminal];
  await send("r1", "show.file", { path: "/w/src/a.ts" });
  await send("r2", "open.terminal", { cwd: "/w", command: "npm test" });
  expect(delivered.map((d) => d.handler)).toEqual([files.id, terminal.id]);
});

it("shows what changed in the Editor at once, with the files as they were sent", async () => {
  installed = [app("editor", "Editor", "show.changes")];
  await send("r1", "show.changes", { paths: [`${WORKSPACE}/src/a.ts`], title: "Fix the total" });
  expect(intentAsk.value).toBeNull();
  expect(delivered).toEqual([{ handler: "dev.mini.editor/view:main", data: { paths: [`${WORKSPACE}/src/a.ts`], title: "Fix the total" } }]);
});

it("opens a spreadsheet, and a table that is no file, at once where one app takes them", async () => {
  const tables = app("tables", "Tables", "open.file", { types: ["text/csv"], extensions: ["csv", "xlsx"] }), whole = app("tables", "Tables", "open.table");
  installed = [reader, tables, whole];
  await send("r1", "open.file", { path: "/w/a.csv", mime: "text/csv" });
  await send("r2", "open.table", { name: "Prices", columns: ["a"], rows: [["1"]] });
  expect(intentAsk.value).toBeNull();
  expect(delivered.map((d) => d.handler)).toEqual([tables.id, whole.id]);
  installed = [editor, tables];
  const asks = send("r3", "open.file", { path: "/w/a.csv", mime: "text/csv" });
  await vi.waitFor(() => expect(root.textContent).toContain("Always use this for spreadsheets"));
  act(() => { [...root.querySelectorAll("button")].find((b) => b.textContent === "Cancel")?.click(); });
  await asks;
});

it("asks when two apps can open it, in plain words, and Always use this is for that kind of file only", async () => {
  installed = [editor, other, reader];
  const first = send("r1", "open.file", { path: `${WORKSPACE}/src/a.ts` });
  await vi.waitFor(() => expect(root.textContent).toContain("Codepad"));
  expect(root.textContent).toContain("Open with");
  expect(root.textContent).toContain("src/a.ts");
  expect(root.textContent).not.toContain("workspace}");
  expect(root.textContent).toContain("Always use this for text and code files");
  expect(root.textContent).not.toContain("Reader");
  expect([...root.querySelectorAll("button")].some((b) => b.textContent === "Open")).toBe(true);
  act(() => { root.querySelector<HTMLButtonElement>('[role="switch"]')?.click(); });
  act(() => { [...root.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((r) => r.textContent?.includes("Codepad"))?.click(); });
  await first;
  expect(settings.value["intents.defaults"]).toEqual({ "open.file:text": other.id });
  await send("r2", "open.file", { path: "/w/b.ts" });
  expect(delivered.at(-1)?.handler).toBe(other.id);
  // A PDF is another kind: it still asks.
  const pdf = send("r3", "open.file", { path: "/w/a.pdf" });
  await vi.waitFor(() => expect(root.textContent).toContain("Always use this for PDFs"));
  act(() => { [...root.querySelectorAll("button")].find((b) => b.textContent === "Cancel")?.click(); });
  await pdf;
});

it("says plainly when no app here opens it", async () => {
  installed = [reader];
  await send("r1", "open.file", { path: "/w/a.ts" });
  expect(delivered).toEqual([]);
  expect(reply).toHaveBeenCalledWith(expect.objectContaining({ re: "r1", ok: false, status: "none" }), "*");
});
