// @vitest-environment happy-dom
// The text in an open file while the file on disk changes under it, is copied, renamed or named again: nothing typed or saved is lost or mixed up.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";

const host = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, disk: {} as Record<string, string>, mtime: {} as Record<string, number>, toasts: [] as string[], kv: {} as Record<string, unknown> }));
const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn() }));
const listeners = vi.hoisted(() => new Map<string, Set<(data: unknown) => void>>());
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  get settings() { return host.settings; }, fs: mocks, cap: vi.fn(async (_c: string, op: string, a: { path?: string; content?: string }) => { if (op === "create" && a.path) host.disk[a.path.split("/").pop() ?? ""] = a.content ?? ""; return {}; }),
  kv: { list: async (prefix: string) => Object.keys(host.kv).filter((k) => k.startsWith(prefix)), getPrefix: async (prefix: string) => Object.entries(host.kv).filter(([k]) => k.startsWith(prefix)).map(([key, value]) => ({ key, value })), get: async (k: string) => host.kv[k], set: async (k: string, v: unknown) => { host.kv[k] = v; }, delete: async (k: string) => { delete host.kv[k]; },
    compareExchange: async (k: string, was: unknown, next: unknown) => { if (JSON.stringify(host.kv[k]) !== JSON.stringify(was)) return false; if (next == null) delete host.kv[k]; else host.kv[k] = JSON.parse(JSON.stringify(next)); return true; } }, context: { workspace: "ws-auto" }, view: { params: {} }, handle: () => () => {},
  ui: { setTitle: () => {}, toast: (t: string) => { host.toasts.push(t); } },
  on: (event: string, cb: (data: unknown) => void) => { const set = listeners.get(event) ?? new Set(); listeners.set(event, set); set.add(cb); return () => { set.delete(cb); }; },
} }));

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

let root: HTMLDivElement;
const name = (p: string) => p.split("/").pop() ?? "";
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const click = async (selector: string) => { const el = root.querySelector<HTMLElement>(selector); expect(el).toBeTruthy(); await act(async () => { el?.click(); }); await flush(); };
const editor = () => EditorView.findFromDOM(root.querySelector(".cm-editor") as HTMLElement) as EditorView;
const type = (text: string) => act(async () => { const v = editor(); v.dispatch({ changes: { from: v.state.doc.length, insert: text } }); });
async function open(file: string) {
  await click(`.trow[title="${file}"]`);
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy());
}
const button = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === label);
const press = async (label: string) => { const b = button(label); expect(b, label).toBeTruthy(); await act(async () => { b?.click(); }); await flush(); };
const back = async () => { await act(async () => { window.dispatchEvent(new Event("focus")); }); await flush(); };
const GONE = "notes.txt was moved or deleted. Your text is still here, but it is not saved.";
/** Another program writes the file: new text and a newer time on disk, with no word to the Editor. */
const outside = (file: string, text: string) => { host.disk[file] = text; host.mtime[file] = (host.mtime[file] ?? 1) + 1; };

beforeEach(async () => {
  localStorage.clear(); listeners.clear(); vi.clearAllMocks();
  host.settings = {}; host.toasts = []; host.kv = {};
  host.disk = { "notes.txt": "one\n", "other.txt": "two\n" }; host.mtime = {};
  mocks.list.mockImplementation(async () => Object.keys(host.disk).map((n) => ({ name: n, kind: "file" })));
  mocks.stat.mockImplementation(async (p: string) => (!(name(p) in host.disk) ? { exists: false } : { exists: true, kind: "file", size: host.disk[name(p)]?.length ?? 0, mtime: host.mtime[name(p)] ?? 1 }));
  mocks.read.mockImplementation(async (p: string) => { const text = host.disk[name(p)]; if (text === undefined) throw Object.assign(new Error("file not found"), { code: "not_found" }); return text; });
  mocks.write.mockImplementation(async (p: string, text: string) => { outside(name(p), text); });
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); }); await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

const undo = async () => { const { undo: back } = await import("@codemirror/commands"); await act(async () => { back(editor()); }); };
const text = () => editor().state.doc.toString();
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const field = async (value: string) => { const f = document.querySelector<HTMLInputElement>('[role="dialog"] input'); expect(f).toBeTruthy(); await act(async () => { if (f) { f.value = value; f.dispatchEvent(new Event("input", { bubbles: true })); } }); };
const pressDialog = async (label: string) => { const b = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((x) => x.textContent === label); expect(b, label).toBeTruthy(); await act(async () => { b?.click(); }); await flush(); };

it("Undo after the file changed on disk never puts deleted text back in another place", async () => {
  host.disk["notes.txt"] = "alpha\nbeta\ngamma\ndelta\n";
  await open("notes.txt");
  await act(async () => { editor().dispatch({ changes: { from: 6, to: 11 }, userEvent: "delete" }); }); // "beta\n" goes
  await press("Save");
  outside("notes.txt", "alpha\ngamma\ndelta\nepsilon\n");
  await back();
  expect(text()).toBe("alpha\ngamma\ndelta\nepsilon\n");
  await undo();
  expect(text()).toBe("alpha\nbeta\ngamma\ndelta\nepsilon\n");
});

it("keeps the cursor on its line when the file changed on disk above it", async () => {
  host.disk["notes.txt"] = "alpha\nbeta\ngamma\n";
  await open("notes.txt");
  await act(async () => { editor().dispatch({ selection: { anchor: 13 } }); });
  outside("notes.txt", "first\nalpha\nbeta\ngamma\n");
  await back();
  const s = editor().state;
  expect(s.doc.lineAt(s.selection.main.head).text).toBe("gamma");
});

it("does not call a file changed when only its time did", async () => {
  await open("notes.txt"); await type("mine");
  outside("notes.txt", "one\n");
  await back();
  expect(root.textContent).not.toContain("changed on disk");
  await press("Save");
  expect(host.disk["notes.txt"]).toBe("one\nmine");
});

it("saves a copy of a file with Windows line endings with the same endings", async () => {
  host.disk["notes.txt"] = "one\r\ntwo\r\n";
  await open("notes.txt"); await type("mine");
  outside("notes.txt", "theirs\r\n"); await back();
  await press("Save a copy");
  await field("copy.txt");
  await pressDialog("Create copy");
  const { mini } = await import("@mini/sdk");
  const made = vi.mocked(mini.cap).mock.calls.find((c) => c[1] === "create");
  expect((made?.[2] as { content?: string } | undefined)?.content).toBe("one\r\ntwo\r\nmine");
});

it("offers the edits back after the disk version was loaded over them, and Undo has them too", async () => {
  await open("notes.txt"); await type("mine");
  outside("notes.txt", "theirs\n"); await back();
  await press("Discard draft and load disk version");
  expect(text()).toBe("theirs\n");
  expect(host.toasts.at(-1)).toBe("notes.txt is as it is on the disk");
  await undo();
  expect(text()).toBe("one\nmine");
  expect(host.disk["notes.txt"]).toBe("theirs\n");
});

it("does not take the place of an open file's unsaved text when a snippet is saved under its name", async () => {
  await open("notes.txt"); await type("mine");
  delete host.disk["notes.txt"]; await back();
  await act(async () => { for (const cb of listeners.get("intent") ?? []) cb({ intent: "share.text", data: { text: "snippet", title: "A snippet" } }); }); await flush();
  await press("Save");
  await field("notes.txt");
  await pressDialog("Save draft");
  expect(root.textContent).toContain("notes.txt is open in another tab");
  expect(host.disk["notes.txt"]).toBeUndefined();
  await pressDialog("Cancel");
  await click('.tab[data-tab="notes.txt"] button');
  expect(text()).toBe("one\nmine");
});

it("a renamed file keeps the indentation chosen for it and what its project asks for on Save", async () => {
  host.disk[".editorconfig"] = "root = true\n[*]\ninsert_final_newline = true\n";
  await import("../src/indent/editorconfig");
  await open("notes.txt"); await back(); await wait(50);
  await type("mine");
  vi.mocked((await import("@mini/sdk")).mini).call = vi.fn(async () => { host.disk["plan.txt"] = host.disk["notes.txt"] ?? ""; delete host.disk["notes.txt"]; return { from: "notes.txt", path: "plan.txt" }; }) as never;
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true })); }); await flush();
  await field("plan.txt"); await pressDialog("Rename");
  expect(root.querySelector('.tab[data-on="true"]')?.textContent).toContain("plan.txt");
  await press("Save");
  expect(host.disk["plan.txt"]).toBe("one\nmine\n");
});

/** Mini goes away with no time to save, and the same view starts again. */
const restart = async () => { act(() => render(null, root)); await flush(); await act(async () => { render(<App />, root); }); await flush(); };
const share = async (data: unknown) => { await act(async () => { for (const cb of listeners.get("intent") ?? []) cb({ intent: "share.text", data }); }); await flush(); };

it("brings a text with no file yet back after Mini went away, with what was typed in it, and only until it is saved or closed", async () => {
  await open("notes.txt");
  await share({ text: "const a = 1;\n", title: "Idea.ts", sourceUrl: "https://example.org/a" });
  await type("const b = 2;\n");
  await wait(700);
  await restart();
  await vi.waitFor(() => expect([...root.querySelectorAll(".tabs li")].map((t) => t.textContent)).toEqual([expect.stringContaining("notes.txt"), expect.stringContaining("Idea.ts")]));
  await act(async () => { root.querySelector<HTMLElement>(".tabs li:last-child button")?.click(); }); await flush();
  expect(text()).toBe("const a = 1;\nconst b = 2;\n");
  expect(root.textContent).toContain("https://example.org/a");
  await press("Save"); await field("idea.ts"); await pressDialog("Save draft");
  await restart();
  expect(root.querySelectorAll(".tabs li")).toHaveLength(2);
  expect(Object.keys(host.kv).filter((k) => k.includes("snippet"))).toEqual([]);
});

it("does not put the text a view was opened with over what was made of it, when Mini opens the view again", async () => {
  const { mini } = await import("@mini/sdk");
  act(() => render(null, root)); await flush();
  (mini.view as { params: unknown; instance?: string }).params = { draft: { text: "handed over", title: "Clip" } };
  (mini.view as { instance?: string }).instance = "view-1";
  try {
    await act(async () => { render(<App />, root); }); await flush();
    await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy(), { timeout: 20_000 });
    await type(", and more"); await wait(700);
    await restart();
    expect(root.querySelectorAll(".tabs li")).toHaveLength(1);
    expect(text()).toBe("handed over, and more");
    await act(async () => { root.querySelector<HTMLElement>(".tabs li .x")?.click(); }); await flush();
    await pressDialog("Don't save");
    await restart();
    expect(root.querySelectorAll(".tabs li")).toHaveLength(0);
  } finally { (mini.view as { params: unknown }).params = {}; }
});

it("Mini is told while there is text that could not be kept, and no longer than that", async () => {
  const said: unknown[] = [], post = vi.spyOn(window.parent, "postMessage").mockImplementation(((m: { type?: string; on?: boolean }) => { if (m?.type === "unsaved") said.push(m.on); }) as never);
  Object.defineProperty(window, "parent", { configurable: true, value: { postMessage: window.parent.postMessage } });
  const { mini } = await import("@mini/sdk"), swap = mini.kv.compareExchange;
  try {
    await open("notes.txt");
    mini.kv.compareExchange = async () => { throw new Error("value is larger than 1 MB"); };
    await type("mine"); await wait(700);
    expect(said).toEqual([true]);
    await press("Save");
    expect(said).toEqual([true, false]);
  } finally { mini.kv.compareExchange = swap; post.mockRestore(); delete (window as { parent?: unknown }).parent; }
});

it("a tab closes once the save under way is over, and an answer given meanwhile is not lost", async () => {
  await open("other.txt"); await open("notes.txt"); await type("mine");
  let release = () => {};
  const write = mocks.write.getMockImplementation();
  mocks.write.mockImplementationOnce(async (p: string, t: string) => { await new Promise<void>((r) => { release = r; }); return write?.(p, t); });
  await press("Save");
  await click('.tab[data-tab="other.txt"] .x');
  await click('.tab[data-tab="notes.txt"] .x');
  expect(root.querySelectorAll(".tabs li")).toHaveLength(2);
  release(); await flush();
  expect(root.querySelectorAll(".tabs li")).toHaveLength(0);
  expect(host.disk["notes.txt"]).toBe("one\nmine");
  // Asked about one file while another is being saved.
  await open("other.txt"); await type("ours"); await open("notes.txt"); await type("more");
  await click('.tab[data-tab="other.txt"] .x');
  mocks.write.mockImplementationOnce(async (p: string, t: string) => { await new Promise<void>((r) => { release = r; }); return write?.(p, t); });
  await act(async () => { button("Save")?.click(); }); await flush();
  await pressDialog("Don't save");
  release(); await flush();
  expect([...root.querySelectorAll(".tabs li")].map((t) => t.getAttribute("data-tab"))).toEqual(["notes.txt"]);
});

it("goes along when Files renames a file that is open, edits and all", async () => {
  const { kinMoves } = await import("../src/kinMoves");
  await open("notes.txt"); await type("mine");
  host.disk["plan.txt"] = host.disk["notes.txt"] ?? ""; delete host.disk["notes.txt"]; host.mtime["plan.txt"] = 9;
  await back();
  expect(root.textContent).toContain(GONE);
  await act(async () => { kinMoves.push({ workspace: "ws-auto", from: "notes.txt", to: "plan.txt" }); }); await flush();
  expect([...root.querySelectorAll(".tabs li")].map((t) => t.getAttribute("data-tab"))).toEqual(["plan.txt"]);
  expect(root.textContent).not.toContain("was moved or deleted");
  expect(root.textContent).not.toContain("changed on disk");
  await press("Save");
  expect(host.disk).toEqual({ "plan.txt": "one\nmine", "other.txt": "two\n" });
});

it.each([" notes.txt", "notes.txt ", ".notes", "a#b%20c?.txt", "cafe\u0301 \u{1F600}.md", "a'b;c.txt"])("opens and saves %j as that file and no other", async (odd) => {
  host.disk = { "notes.txt": "another\n", [odd]: "one\n" };
  await act(async () => { root.querySelector<HTMLElement>('[aria-label="Refresh files"], [aria-label="Refresh"]')?.click(); }); await flush();
  const row = [...root.querySelectorAll<HTMLElement>(".trow[data-path]")].find((r) => r.dataset.path === odd);
  expect(row).toBeTruthy();
  await act(async () => { row?.click(); });
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy()); await flush();
  await type("mine"); await press("Save");
  expect(host.disk).toEqual({ "notes.txt": "another\n", [odd]: "one\nmine" });
  await restart();
  await vi.waitFor(() => expect([...root.querySelectorAll(".tabs li")].map((t) => t.getAttribute("data-tab"))).toEqual([odd]));
});

it("brings unsaved edits back though another pane's tabs were the ones remembered, and nothing that was saved", async () => {
  await open("notes.txt"); await type("mine"); await wait(700);
  act(() => render(null, root)); await flush();
  // The other pane wrote its own list of tabs last, and a draft that reads as its file does was left behind.
  const key = Object.keys(host.kv).find((k) => k.startsWith("mini.editor.open.v1:")) ?? "";
  host.kv[key] = { paths: ["other.txt"], active: "other.txt" };
  host.disk["third.txt"] = "three\n"; host.kv["mini.editor.fileDraft.v2:third.txt"] = { text: "three\n", mtime: 1, at: 1 };
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect([...root.querySelectorAll(".tabs li")].map((t) => t.getAttribute("data-tab"))).toEqual(["other.txt", "notes.txt"])); await flush();
  expect(root.querySelector('.tabs li[data-on="true"]')?.getAttribute("data-tab")).toBe("other.txt");
  await act(async () => { root.querySelector<HTMLElement>('.tab[data-tab="notes.txt"] button')?.click(); }); await flush();
  expect(text()).toBe("one\nmine");
  expect(root.querySelectorAll(".tabs li")).toHaveLength(2);
});

it("offers a copy of a text in an older form, and leaves the file as it is", async () => {
  const read = mocks.read.getMockImplementation(), bytes = { "notes.txt": "caf\xe9 \x93yes\x94\r\n", "other.txt": "\x89PNG\x00\x01\xe9" } as Record<string, string>;
  mocks.read.mockImplementation(async (p: string, o?: { encoding?: string; length?: number }) => {
    if (o?.encoding !== "base64") throw Object.assign(new Error('file is not valid UTF-8 text; read it with encoding "base64"'), { code: "invalid_input" });
    return o.length ? { data: btoa((bytes[name(p)] ?? "").slice(0, o.length)) } : btoa(bytes[name(p)] ?? "");
  });
  try {
    await click('.trow[title="other.txt"]');
    expect(root.textContent).toContain("This looks like a binary file");
    expect(button("Open a copy")).toBeUndefined();
    await click('.trow[title="notes.txt"]');
    await press("Open a copy");
    await vi.waitFor(() => expect(text()).toBe("caf\u00e9 \u201cyes\u201d\n"));
    await press("Save");
    expect(document.querySelector<HTMLInputElement>('[role="dialog"] input')?.value).toBe("notes copy.txt");
    expect(mocks.write).not.toHaveBeenCalled();
  } finally { mocks.read.mockImplementation(read as never); }
});

it("takes the disk version in once the edits that stood in its way are undone", async () => {
  await open("notes.txt"); await type("mine");
  outside("notes.txt", "theirs\n"); await back();
  expect(root.textContent).toContain("changed on disk while you have unsaved edits");
  await undo(); await back();
  expect(text()).toBe("theirs\n");
  expect(root.textContent).not.toContain("changed on disk");
});

it("Save takes the disk version in when there are no edits left to save", async () => {
  await open("notes.txt"); await type("mine");
  outside("notes.txt", "theirs\n"); await back();
  await undo(); await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true })); }); await flush();
  expect(text()).toBe("theirs\n");
  expect(mocks.write).not.toHaveBeenCalled();
  expect(root.textContent).not.toContain("Your draft is still open");
});

const lost = () => { const write = mocks.write.getMockImplementation(); mocks.write.mockImplementationOnce(async (p: string, t: string) => { await write?.(p, t); throw Object.assign(new Error("lost"), { code: "network_error" }); }); };
it("knows its own text in the file when the answer to a Save was lost, and saves what was typed after it", async () => {
  await open("notes.txt"); await type("mine");
  lost(); await press("Save");
  expect(root.textContent).toContain("Could not save notes.txt");
  await type(", more"); await back();
  expect(root.textContent).not.toContain("changed on disk");
  await press("Save");
  expect(host.disk["notes.txt"]).toBe("one\nmine, more");
  await type("!"); lost(); await press("Save");
  await press("Save"); // straight away, with nothing typed and no look in between
  expect(root.textContent).not.toContain("changed on disk");
  expect(root.querySelector(".sb.unsaved")).toBeNull();
});

it("finds no conflict where another pane or the Agent wrote the very text that is here", async () => {
  await open("notes.txt"); await type("mine");
  outside("notes.txt", "one\nmine"); await back();
  expect(root.textContent).not.toContain("changed on disk");
  expect(root.querySelector(".sb.unsaved")).toBeNull();
  outside("notes.txt", "theirs\n"); await back();
  expect(text()).toBe("theirs\n");
  await type("A"); outside("notes.txt", "other\n"); await back();
  expect(root.textContent).toContain("changed on disk");
  outside("notes.txt", "theirs\nA");
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true })); }); await flush();
  expect(root.textContent).not.toContain("changed on disk");
});

it("keeps this pane's unsaved text once the other pane, whose draft was in its place, has saved the file", async () => {
  await open("notes.txt");
  const key = "mini.editor.fileDraft.v2:notes.txt";
  host.kv[key] = { text: "one\nother pane", mtime: 1, at: 1 }; // typed there first
  await type("mine"); await wait(800);
  expect((host.kv[key] as { text: string }).text).toBe("one\nother pane");
  expect(root.textContent).toContain("Could not save a recovery draft");
  delete host.kv[key]; outside("notes.txt", "one\nother pane"); await back(); await wait(800);
  expect((host.kv[key] as { text?: string } | undefined)?.text).toBe("one\nmine");
  expect(root.textContent).not.toContain("Could not save a recovery draft");
});

it("a file that is back with the very text that is here is saved, as after a copy of it under its own name", async () => {
  await open("notes.txt"); await type("mine");
  delete host.disk["notes.txt"]; await back();
  expect(root.textContent).toContain(GONE);
  await press("Save a copy"); await field("notes.txt"); await pressDialog("Create copy");
  await back();
  expect(root.textContent).not.toContain("moved or deleted"); expect(root.textContent).not.toContain("changed on disk");
  expect(root.querySelector(".sb.unsaved")).toBeNull();
});

it("has no conflict any more once the other change was taken back", async () => {
  await open("notes.txt"); await type("mine");
  outside("notes.txt", "theirs\n"); await back();
  expect(root.textContent).toContain("changed on disk");
  outside("notes.txt", "one\n"); await back();
  expect(root.textContent).not.toContain("changed on disk");
  await press("Save");
  expect(host.disk["notes.txt"]).toBe("one\nmine");
});

it("saves the draft over the disk version once both were compared, and Undo still has the other one", async () => {
  await open("notes.txt"); await type("mine");
  outside("notes.txt", "theirs\n"); await back();
  await press("Compare versions");
  outside("notes.txt", "newer\n"); // since it was read for the comparison
  await pressDialog("Save your draft over it");
  expect(host.disk["notes.txt"]).toBe("newer\n");
  expect(root.textContent).toContain("changed on disk");
  await press("Compare versions"); await pressDialog("Save your draft over it");
  expect(host.disk["notes.txt"]).toBe("one\nmine");
  expect(root.textContent).not.toContain("changed on disk");
  expect(text()).toBe("one\nmine");
  await undo();
  expect(text()).toBe("newer\n");
});

it("always has a draft of the unsaved text while the file is renamed", async () => {
  await open("notes.txt"); await type("mine"); await wait(700);
  vi.mocked((await import("@mini/sdk")).mini).call = vi.fn(async () => { host.disk["plan.txt"] = host.disk["notes.txt"] ?? ""; delete host.disk["notes.txt"]; return { from: "notes.txt", path: "plan.txt" }; }) as never;
  const drafts = () => Object.entries(host.kv).filter(([k]) => k.startsWith("mini.editor.fileDraft.v2:")).map(([k, v]) => [k.slice(25), (v as { text: string }).text]);
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true })); }); await flush();
  await field("plan.txt");
  const seen = new Set<number>(), look = setInterval(() => seen.add(drafts().length), 1);
  await pressDialog("Rename"); await wait(100);
  clearInterval(look);
  expect(drafts()).toEqual([["plan.txt", "one\nmine"]]);
  expect(seen.has(0)).toBe(false);
});

/** Mini was closed while another program wrote the file. */
const whileClosed = async (file: string, now: string) => { await wait(700); act(() => render(null, root)); await flush(); outside(file, now); await act(async () => { render(<App />, root); }); await flush(); };

it("saves a draft from before a restart over the disk version too, once both were compared", async () => {
  await open("notes.txt"); await type("mine");
  await whileClosed("notes.txt", "theirs\n");
  expect(root.textContent).toContain("changed on disk");
  await press("Compare versions"); await pressDialog("Save your draft over it");
  expect(host.disk["notes.txt"]).toBe("one\nmine");
  expect(root.textContent).not.toContain("changed on disk");
});

it("finds no conflict after a restart when the file reads as it did, written again or changed back", async () => {
  await open("notes.txt"); await type("mine");
  await whileClosed("notes.txt", "one\n");
  expect(text()).toBe("one\nmine");
  expect(root.textContent).not.toContain("changed on disk");
  outside("notes.txt", "theirs\n"); await back(); await wait(700);
  expect(root.textContent).toContain("changed on disk");
  outside("notes.txt", "one\n"); await back(); await wait(700);
  await restart();
  expect(root.textContent).not.toContain("changed on disk");
  await press("Save");
  expect(host.disk["notes.txt"]).toBe("one\nmine");
});

it("lets go of a draft that reads as its file with Windows line ends does, so an old text never comes back later", async () => {
  host.disk["notes.txt"] = "one\r\ntwo\r\n"; host.kv["mini.editor.fileDraft.v2:notes.txt"] = { text: "one\ntwo\n", mtime: 1, at: Date.now() };
  await open("notes.txt"); await flush();
  expect(Object.keys(host.kv).filter((k) => k.includes("fileDraft"))).toEqual([]);
});

it("Save on a file with no edits takes in what another program wrote, and speaks of no draft", async () => {
  await open("notes.txt");
  outside("notes.txt", "theirs\n");
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true })); }); await flush();
  expect(root.textContent).not.toContain("changed on disk");
  expect(text()).toBe("theirs\n");
  expect(host.disk["notes.txt"]).toBe("theirs\n");
});

it("says that a file is read-only, not that it is elsewhere, and offers a copy of the text", async () => {
  await open("notes.txt"); await type("mine");
  mocks.write.mockRejectedValueOnce(Object.assign(new Error("file: permission denied by the operating system"), { code: "forbidden" }));
  await press("Save");
  expect(root.textContent).toContain("Could not save notes.txt: This computer does not allow it. The file or its folder may be read-only.");
  expect(root.textContent).not.toContain("outside your workspace folder");
  await press("Save a copy"); await field("copy.txt"); await pressDialog("Create copy");
  expect(host.disk["copy.txt"]).toBe("one\nmine");
  expect(host.disk["notes.txt"]).toBe("one\n");
  expect(root.textContent).not.toContain("Could not save");
});

it("Save a copy starts with a free name beside the file", async () => {
  host.disk["notes copy.txt"] = "older copy\n";
  await act(async () => { root.querySelector<HTMLElement>('[aria-label="Refresh files"]')?.click(); }); await flush();
  await open("notes.txt"); await type("mine");
  outside("notes.txt", "theirs\n"); await back();
  await press("Save a copy");
  expect(document.querySelector<HTMLInputElement>('[role="dialog"] input')?.value).toBe("notes copy 2.txt");
  await pressDialog("Create copy");
  expect(host.disk["notes copy 2.txt"]).toBe("one\nmine");
  expect(host.disk["notes copy.txt"]).toBe("older copy\n");
});

it("a text with no file yet is offered a name made from its title, one that is free", async () => {
  host.disk["Shopping list.md"] = "older\n";
  await act(async () => { root.querySelector<HTMLElement>('[aria-label="Refresh files"]')?.click(); }); await flush();
  await share({ text: "milk\n", title: "Shopping list", language: "markdown" });
  await press("Save");
  expect(document.querySelector<HTMLInputElement>('[role="dialog"] input')?.value).toBe("Shopping list copy.md");
  await pressDialog("Save draft");
  expect(host.disk["Shopping list copy.md"]).toBe("milk\n");
  expect(host.disk["Shopping list.md"]).toBe("older\n");
});

it("shows what an open file has become when it is no text to edit any more, and keeps edits as a conflict", async () => {
  await open("other.txt"); await type("mine"); await open("notes.txt");
  const stat = mocks.stat.getMockImplementation();
  mocks.stat.mockImplementation(async (p: string) => ({ ...await stat?.(p), size: 3 * 1048576 }));
  mocks.read.mockClear(); outside("notes.txt", "grown"); outside("other.txt", "grown"); await back();
  expect(root.textContent).toContain("3.0 MB is too large to edit here");
  expect(root.querySelector(".sb.saved")).toBeNull();
  expect(mocks.read).not.toHaveBeenCalled();
  await click('.tab[data-tab="other.txt"] button');
  expect(text()).toBe("two\nmine");
  expect(root.textContent).toContain("changed on disk while you have unsaved edits");
});

it("does not go on showing the old text of a file that was written as something else than UTF-8", async () => {
  await open("notes.txt");
  const read = mocks.read.getMockImplementation();
  mocks.read.mockImplementation(async (p: string, o?: { encoding?: string; length?: number }) => {
    if (name(p) !== "notes.txt") return read?.(p);
    if (o?.encoding !== "base64") throw Object.assign(new Error('file is not valid UTF-8 text; read it with encoding "base64"'), { code: "invalid_input" });
    return { data: btoa("caf\xe9 \x93yes\x94\r\n") };
  });
  outside("notes.txt", "older"); await back();
  expect(root.textContent).toContain("This text is in an older form");
  expect(button("Open a copy")).toBeTruthy();
});
