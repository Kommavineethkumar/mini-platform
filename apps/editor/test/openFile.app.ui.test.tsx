// @vitest-environment happy-dom
// "Open in Editor" from another app (`open.file`), through the whole app: a file named by its full path, `${workspace}/…` or a
// plain path opens at the line and column, on an Editor that is open and on one the hand-off opened. A file that is somewhere
// else is said once, in words. "Show in Files" goes through the same kind of hand-off.
import { EditorView } from "@codemirror/view";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { WORKSPACE } from "../src/paths";
import { sessionKey } from "../src/session";

const f = vi.hoisted(() => ({
  on: new Map<string, (data: unknown) => void>(),
  launched: null as null | { intent: string; data: unknown },
  kv: new Map<string, unknown>(),
  send: vi.fn(async () => ({ ok: true })),
  openView: vi.fn(),
  toast: vi.fn(),
  besideItem: vi.fn(() => () => {}),
}));
const ROOT = "/home/ada/mini", CODE = "one\ntwo words\nthree\nfour\n";
const files: Record<string, string> = { "src/a.ts": CODE, "b.txt": "b\n", Makefile: "all:\n\techo hi\n", "pic.png": "\0png", "src\\a.ts": "another file\n" };
const rel = (p: string): string => {
  if (p === WORKSPACE || p === ROOT) return "";
  for (const root of [`${WORKSPACE}/`, `${ROOT}/`]) if (p.startsWith(root)) return p.slice(root.length);
  throw Object.assign(new Error("that path is outside the folders this app may use"), { code: "forbidden" });
};
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  settings: {}, context: { workspace: "ws-a" }, handle: () => () => {},
  view: { get params() { return f.launched ?? undefined; } },
  fs: {
    list: async (p: string) => {
      const at = rel(p) ? `${rel(p)}/` : "";
      return [...new Set(Object.keys(files).filter((x) => x.startsWith(at)).map((x) => x.slice(at.length).split("/")[0] ?? ""))].map((name) => ({ name, kind: files[at + name] === undefined ? "dir" : "file" }));
    },
    stat: async (p: string) => {
      const r = rel(p), text = files[r];
      if (text !== undefined) return { exists: true, kind: "file", name: r.split("/").pop(), size: text.length, mtime: 1 };
      return r === "" || r === "src" ? { exists: true, kind: "dir", name: r || "mini", size: 0, mtime: 1 } : { exists: false };
    },
    read: async (p: string) => files[rel(p)] ?? "",
    write: async () => ({}), watch: async () => () => {},
  },
  kv: { get: async (k: string, ws?: string) => f.kv.get(`${ws}|${k}`), set: async (k: string, v: unknown, ws?: string) => { f.kv.set(`${ws}|${k}`, structuredClone(v)); }, delete: async () => {} },
  intents: { send: f.send }, ui: { setTitle: () => {}, toast: f.toast, openView: f.openView, besideItem: f.besideItem },
  sidebar: { set: async () => 0, on: () => () => {} },
  // As the SDK: the hand-off the view was opened with reaches the first listener.
  on: (event: string, cb: (data: unknown) => void) => {
    f.on.set(event, cb);
    if (event === "intent" && f.launched) { const i = f.launched; queueMicrotask(() => cb(i)); }
    return () => { f.on.delete(event); };
  },
} }));

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

let root: HTMLDivElement;
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const open = async () => { await act(async () => { render(<App />, root); }); await flush(); };
/** As the shell: the params arrive as a command, and the SDK reads the hand-off out of them. */
const hand = async (data: unknown, intent = "open.file") => {
  const params = { intent, data, from: "dev.mini.terminal" };
  await act(async () => { f.on.get("command")?.({ name: "view.params", args: params }); f.on.get("intent")?.(params); });
  await flush();
};
const tabs = () => [...root.querySelectorAll(".tabs li.tab:not([aria-hidden])")].map((t) => t.getAttribute("title"));
const front = () => root.querySelector('.tabs li.tab[data-on="true"]')?.getAttribute("title");
const at = () => {
  const el = root.querySelector<HTMLElement>(".cm-editor"), view = el && EditorView.findFromDOM(el);
  if (!view) throw new Error("no editor");
  const head = view.state.selection.main.head, line = view.state.doc.lineAt(head);
  return { line: line.number, column: head - line.from + 1 };
};

beforeEach(() => { localStorage.clear(); f.on.clear(); f.kv.clear(); f.launched = null; vi.clearAllMocks(); root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("opens the file at the line and column, however its path is written", async () => {
  await open();
  await hand({ path: `${ROOT}/src/a.ts`, page: { line: 2, column: 5 } });
  await vi.waitFor(() => expect(front()).toBe("src/a.ts"));
  expect(at()).toEqual({ line: 2, column: 5 });
  await hand({ path: `${WORKSPACE}/src/a.ts`, mime: "text/plain", page: { line: 4 } });
  expect(at().line).toBe(4);
  await hand({ path: "Makefile", mime: "text/plain", page: { line: 2 } });
  await vi.waitFor(() => expect(front()).toBe("Makefile"));
  expect(tabs()).toEqual(["src/a.ts", "Makefile"]);
});

it("opened by the hand-off, it brings the tabs back and shows the file in front of them, at the line", async () => {
  f.kv.set(`ws-a|${sessionKey("ws-a")}`, { v: 1, paths: ["b.txt"], active: "b.txt" });
  f.launched = { intent: "open.file", data: { path: `${ROOT}/src/a.ts`, page: { line: 3 } } };
  await open();
  await vi.waitFor(() => expect(front()).toBe("src/a.ts"));
  await flush();
  expect(tabs()).toContain("b.txt");
  expect(front()).toBe("src/a.ts");
  expect(at().line).toBe(3);
});

it("does the same for a file link", async () => {
  f.launched = { intent: "open.url", data: { url: `file://${ROOT}/src/a.ts` } };
  await open();
  await vi.waitFor(() => expect(front()).toBe("src/a.ts"));
});

it("says once and plainly that a file is outside the workspace folder, and leaves the tabs alone", async () => {
  await open();
  await hand({ path: "/etc/hosts", page: { line: 1 } });
  const words = "hosts is not in your workspace folder, so the Editor can't open it.";
  expect(root.textContent?.split(words)).toHaveLength(2);
  expect(f.toast).not.toHaveBeenCalled();
  expect(tabs()).toEqual([]);
});

it("hands a picture to Files, which any app may do", async () => {
  await open();
  await hand({ path: `${ROOT}/pic.png` });
  const button = await vi.waitFor(() => { const b = [...root.querySelectorAll("button")].find((x) => x.textContent === "Show in Files"); if (!b) throw new Error("no button"); return b; });
  await act(async () => { button.click(); });
  expect(f.send).toHaveBeenCalledWith({ intent: "show.file", data: { path: `${WORKSPACE}/pic.png` } });
  expect(f.openView).not.toHaveBeenCalled();
});

it("tells Mini which file is in front, by its path and name", async () => {
  await open();
  expect(f.besideItem).toHaveBeenLastCalledWith(null);
  await hand({ path: "src/a.ts" });
  await vi.waitFor(() => expect(front()).toBe("src/a.ts"));
  expect(f.besideItem).toHaveBeenLastCalledWith({ kind: "file", path: "src/a.ts", title: "a.ts" });
});

it("the hand-off a view was opened with is not done again after a restart: the file the person went on to stays in front", async () => {
  f.launched = { intent: "open.file", data: { path: `${ROOT}/src/a.ts`, page: { line: 3 } } };
  await open();
  await vi.waitFor(() => expect(front()).toBe("src/a.ts"));
  await hand({ path: `${ROOT}/b.txt` });
  await vi.waitFor(() => expect(front()).toBe("b.txt"));
  await act(async () => { window.dispatchEvent(new Event("pagehide")); }); await flush();
  await act(async () => { render(null, root); });
  await open(); await flush();
  await vi.waitFor(() => expect(front()).toBe("b.txt"));
  // Asked for once more by a person, it opens.
  await hand({ path: `${ROOT}/src/a.ts`, page: { line: 3 } });
  await vi.waitFor(() => expect(front()).toBe("src/a.ts"));
});

it("a file with a backslash in its name opens as itself, not as the file in the folder of that name", async () => {
  await open();
  await act(async () => { root.querySelector<HTMLElement>(`[data-path="${CSS.escape("src\\a.ts")}"]`)?.click(); }); await flush();
  await vi.waitFor(() => expect(front()).toBe("src\\a.ts"));
  expect(root.querySelector(".cm-content")?.textContent).toContain("another file");
});
