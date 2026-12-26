// @vitest-environment happy-dom
// Set changes aside through the app, over a real git folder (gitHost.ts) with the host's own `stash` (crates/mini-caps/src/git/branches.rs).
import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { WORKSPACE } from "../src/paths";
import { gitHost, refusal } from "./gitHost";

const mocks = vi.hoisted(() => ({
  host: null as unknown as ReturnType<typeof import("./gitHost").gitHost>, git: {} as Record<string, unknown>, kv: new Map<string, unknown>(), stash: [] as string[],
  toast: vi.fn(), toastError: vi.fn(), send: vi.fn(), settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(),
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  get fs() { return mocks.host.fs; }, get settings() { return mocks.settings; }, get git() { return mocks.git; },
  kv: { get: async (k: string) => structuredClone(mocks.kv.get(k)), set: async (k: string, v: unknown) => { mocks.kv.set(k, structuredClone(v)); }, delete: async (k: string) => { mocks.kv.delete(k); }, list: async () => [] },
  context: { workspace: "w" }, handle: () => () => {}, view: { params: undefined }, intents: { send: mocks.send },
  ui: { setTitle: () => {}, toast: mocks.toast, toastError: mocks.toastError },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
} }));
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));
vi.setConfig({ testTimeout: 40_000 });
const soon = (fn: () => unknown) => vi.waitFor(fn, { timeout: 8_000 });

/** What the host answers, done with the same git commands. */
function gitOf(h: ReturnType<typeof gitHost>) {
  const op = (name: string) => { mocks.stash.push(name); if (h.refused.error) throw h.refused.error; };
  const list = () => { try { return h.run("stash", "list", "-z", "--format=%H%x1f%ct%x1f%gs").split("\0").filter(Boolean).map((r, n) => { const [sha = "", at, said = ""] = r.split("\x1f"), m = /^(?:On|WIP on) ([^:]+): (.*)$/.exec(said); return { ref: `stash@{${n}}`, sha, at: Number(at) * 1000, branch: m?.[1] ?? null, message: said.startsWith("On ") ? m?.[2] ?? null : null }; }); } catch { return []; } };
  const files = (sha: string) => { try { return h.run("diff", "--name-status", "--no-renames", "-z", `${sha}^1`, sha).split("\0").filter(Boolean); } catch { return []; } };
  const push = (args: string[]) => { h.free("stash", ...args); };
  return { ...h.git,
    branches: async () => { const current = h.run("symbolic-ref", "--short", "HEAD").trim(); return { current, branches: h.run("for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n").filter(Boolean).map((name) => ({ name, head: "", upstream: null, current: name === current, remote: false, at: 1000, subject: "" })) }; },
    diff: async (o: { commit?: string; paths?: string[] } = {}) => o.commit ? { files: [], patch: h.run("diff-tree", "-p", "--root", "-m", "--first-parent", "--no-commit-id", o.commit, "--", ...(o.paths ?? [])), truncated: false } : h.git.diff(o),
    commitInfo: async ({ rev }: { rev: string }) => {
      const parents = h.run("log", "-1", "--format=%P", rev).trim().split(" ").filter(Boolean), tree = parents[0] ?? "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
      const got = h.run("diff", "--name-status", "--no-renames", "-z", tree, rev).split("\0").filter(Boolean), out = [];
      for (let i = 0; i < got.length; i += 2) out.push({ path: got[i + 1], status: ({ A: "added", D: "deleted" } as Record<string, string>)[got[i] ?? ""] ?? "modified", additions: 1, deletions: 0, binary: false });
      return { sha: rev, parents, files: out };
    },
    stashList: async () => { op("list"); return list(); },
    stashSave: async (o: { message?: string }) => { op("save"); push(["push", "-q", "--include-untracked", ...(o.message ? ["-m", o.message] : [])]); return { ...(await h.git.status()), stash: list()[0] ?? null }; },
    stashRestore: async (o: { ref: string }) => {
      op("restore");
      const mine = files(o.ref).filter((_, i) => i % 2), dirty = (await h.git.status()).files.map((f) => f.path).filter((p) => mine.includes(p));
      if (dirty.length) throw refusal("conflict", "would overwrite", { reason: "would_overwrite", files: dirty });
      try { push(["apply", "-q", o.ref]); } catch { /* a conflict: git left its marks */ }
      const status = await h.git.status(), conflicts = status.files.filter((f) => f.conflicted).map((f) => f.path);
      if (!conflicts.length) push(["drop", "-q", list().find((s) => s.sha === o.ref)?.ref ?? ""]);
      return { ...status, restored: { sha: o.ref, conflicts, kept: conflicts.length > 0 } };
    },
    stashDrop: async (o: { ref: string }) => { op("drop"); push(["drop", "-q", list().find((s) => s.sha === o.ref)?.ref ?? ""]); return {}; },
  };
}

let root: HTMLDivElement;
const h = () => mocks.host;
const mount = async (settings: Record<string, unknown> = { labsCommit: true }) => { mocks.settings = settings; root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); await soon(() => expect(root.querySelector(".trow")).not.toBeNull()); };
const unmount = () => { act(() => render(null, root)); root.remove(); };
const wait = async (ms: number) => { for (let t = 0; t < ms; t += 25) await act(async () => { await new Promise((r) => setTimeout(r, 25)); }); };
const back = async () => { await act(async () => { window.dispatchEvent(new Event("focus")); }); };
const find = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent === name || x.getAttribute("aria-label") === name);
const press = async (name: string) => { await soon(() => { expect(find(name)).toBeTruthy(); expect(find(name)?.disabled).toBe(false); }); await act(async () => { find(name)?.click(); }); };
const dialog = () => document.querySelector<HTMLElement>(".mini-dialog");
const changesOpen = async () => { await soon(() => expect(root.querySelector(".ed-branch")?.textContent).toContain("main")); await act(async () => { root.querySelector<HTMLButtonElement>(".ed-branch")?.click(); }); await soon(() => expect(root.querySelector(".ed-commit")).not.toBeNull()); };
const kept = () => [...root.querySelectorAll(".sa-what")].map((x) => x.textContent ?? "");
const said = () => root.querySelector(".gc-said")?.textContent ?? "";
const write = async (words: string) => { await act(async () => { const i = dialog()?.querySelector("input"); if (!i) throw new Error("no field"); i.value = words; i.dispatchEvent(new Event("input", { bubbles: true })); }); };
const open = async (path: string) => { await act(async () => { root.querySelector<HTMLElement>(`.trow[title="${path}"]`)?.click(); }); await soon(() => expect(root.querySelector('.tab[data-on="true"]')?.getAttribute("title")).toBe(path)); };
const type = async (text: string) => { await wait(60); await act(async () => { const v = EditorView.findFromDOM(root.querySelector<HTMLElement>(".cm-editor") as HTMLElement); v?.contentDOM.blur(); v?.dispatch({ changes: { from: 0, insert: text } }); }); };

beforeEach(() => {
  localStorage.clear(); mocks.heard.clear(); mocks.kv.clear(); mocks.stash.length = 0;
  for (const f of [mocks.toast, mocks.toastError, mocks.send]) f.mockReset();
  mocks.send.mockResolvedValue({ ok: true });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const g = gitHost(); mocks.host = g; mocks.git = gitOf(g);
  g.run("init", "-q", "-b", "main");
  g.put("a.txt", "one\ntwo\n"); g.put("b.txt", "b\n"); g.commit(); g.run("branch", "other");
});
afterEach(() => { unmount(); vi.unstubAllGlobals(); mocks.host.end(); });

/** Two changed files and a new one, set aside from the Changes view. */
async function setAside(words = "fix rounding") {
  h().put("a.txt", "one\nTWO\n"); h().put("b.txt", "B\n"); h().put("new.txt", "n\n");
  await mount(); await changesOpen();
  await press("Set these aside…");
  await soon(() => expect(dialog()?.textContent).toContain("Set 3 files aside?"));
  expect(dialog()?.textContent).toContain("new files too");
  if (words) await write(words);
  await press("Set aside");
  await soon(() => expect(kept()[0]).toMatch(/^Set aside: .*3 files, today /));
}

it("sets everything aside with a few words, shows it, lets it be read, and brings it back", async () => {
  await setAside();
  expect(kept()[0]).toMatch(/^Set aside: fix rounding, 3 files, today \d+:\d\d/);
  await soon(() => expect(said()).toContain("Set 3 files aside. The folder reads as it did at your last commit."));
  expect(h().text("a.txt")).toBe("one\ntwo\n"); expect(existsSync(join(h().dir, "new.txt"))).toBe(false);
  await act(async () => { root.querySelector<HTMLButtonElement>(".sa-what")?.click(); });
  await soon(() => expect(dialog()?.querySelector(".dr.add")?.textContent).toContain("TWO"));
  expect([...dialog()?.querySelectorAll(".sa-file .n") ?? []].map((x) => x.textContent)).toEqual(["a.txt", "b.txt", "new.txt"]);
  await act(async () => { dialog()?.querySelectorAll<HTMLButtonElement>(".sa-file")[2]?.click(); });
  await soon(() => expect(dialog()?.querySelector(".dr.add .tx")?.textContent).toBe("n"));
  await press("Bring back");
  await soon(() => expect(said()).toContain("Brought 3 files back."));
  expect([h().text("a.txt"), h().text("b.txt"), h().text("new.txt")]).toEqual(["one\nTWO\n", "B\n", "n\n"]);
  expect(kept()).toEqual([]);
});

it("keeps the copy when bringing back meets a conflict, says so, and the marks are there to settle", async () => {
  await setAside();
  h().put("a.txt", "one\nother\n"); h().commit("meanwhile"); await back();
  await act(async () => { root.querySelector<HTMLButtonElement>(".sa-row .btn")?.click(); });
  await soon(() => expect(said()).toContain("a.txt changed here meanwhile too, so it is in conflict. Open it to choose what stays. The set-aside copy is kept"));
  expect(kept()).toHaveLength(1); expect(h().text("a.txt")).toContain("<<<<<<<"); expect(h().text("new.txt")).toBe("n\n");
  expect(root.querySelector(".gc-row")?.textContent).toContain("conflict");
  expect(find("Set these aside…")).toBeUndefined();
});

it("never writes over changes that are only on disk", async () => {
  await setAside();
  h().put("a.txt", "mine\n"); await back(); await soon(() => expect(root.querySelector(".gc-row")).not.toBeNull());
  await act(async () => { root.querySelector<HTMLButtonElement>(".sa-row .btn")?.click(); });
  await soon(() => expect(said()).toContain("Nothing was brought back: a.txt here has changes that are not committed"));
  expect(h().text("a.txt")).toBe("mine\n"); expect(kept()).toHaveLength(1);
});

it("asks before it deletes, and deletes only then", async () => {
  await setAside();
  await act(async () => { root.querySelector<HTMLButtonElement>(".sa-what")?.click(); });
  await press("Delete…");
  await soon(() => expect(dialog()?.textContent).toContain("The set-aside copy of your changes to 3 files goes. This can't be undone."));
  await press("Keep them"); expect(mocks.stash).not.toContain("drop");
  await press("Delete…"); await press("Delete for good");
  await soon(() => expect(kept()).toEqual([])); expect(h().run("stash", "list")).toBe("");
});

it("only some files: the command goes to Terminal and nothing is done here", async () => {
  h().put("a.txt", "A\n"); h().put("it's.txt", "x\n");
  await mount(); await changesOpen(); await soon(() => expect(root.querySelectorAll(".gc-tick").length).toBe(2));
  await act(async () => { root.querySelector<HTMLElement>(".gc-tick")?.click(); });
  await press("Set these aside…"); await soon(() => expect(dialog()?.textContent).toContain("Set 1 file aside?")); await write("half");
  await press("Put the command in Terminal");
  expect(mocks.send).toHaveBeenLastCalledWith({ intent: "open.terminal", data: { cwd: `${WORKSPACE}/`, command: "git stash push --include-untracked -m half -- 'it'\\''s.txt'" } });
  expect(mocks.stash).not.toContain("save"); expect(h().text("a.txt")).toBe("A\n");
});

it("edits that are not saved are saved first, on a press, and never lost", async () => {
  await mount({ labsCommit: true, autosave: false }); await open("a.txt"); await type("typed "); h().put("b.txt", "B\n"); await back();
  await changesOpen(); await press("Set these aside…");
  await soon(() => expect(dialog()?.textContent).toContain("a.txt has edits that are not saved. Save it first"));
  expect(find("Set aside")?.disabled).toBe(true);
  await press("Save it"); await press("Set aside");
  await soon(() => expect(kept()[0]).toContain("2 files"));
  expect(h().run("show", "stash@{0}:a.txt")).toBe("typed one\ntwo\n");
});

it("back on the branch it was set aside on, the branch line asks once", async () => {
  h().put("a.txt", "A\n"); h().put("new.txt", "n\n"); h().free("stash", "push", "-q", "-u"); h().run("switch", "-q", "other");
  await mount({ labsBranchWork: true }); await soon(() => expect(root.querySelector(".ed-branch")?.textContent).toContain("other"));
  await wait(300); expect(root.querySelector(".ed-ext")).toBeNull();
  h().run("switch", "-q", "main"); await back();
  await soon(() => expect(root.querySelector(".ed-ext")?.textContent).toContain("You're on main now. You set 2 files aside here. Bring them back?"));
  await press("Bring back");
  await soon(() => expect(mocks.toast).toHaveBeenCalledWith("Brought 2 files back."));
  expect(h().text("a.txt")).toBe("A\n"); expect(root.querySelector(".ed-ext")).toBeNull();
});

it("with the labs off, or where git can't do it, there is nothing", async () => {
  h().put("a.txt", "A\n");
  await mount({}); await wait(300); expect(mocks.stash).toEqual([]); unmount();
  mocks.git = { ...mocks.git, stashList: async () => { throw refusal("invalid_input", "unknown op"); } };
  await mount(); await changesOpen(); await wait(200); expect(find("Set these aside…")).toBeUndefined();
});

it("asks git for the list again when something was set aside, not with every save", async () => {
  await setAside(); await wait(300);
  const asked = () => mocks.stash.filter((x) => x === "list").length, before = asked();
  for (const text of ["one\n2\n", "one\n3\n"]) { h().put("a.txt", text); await back(); await soon(() => expect(root.querySelector(".ed-branch")?.textContent).toContain("1 changed")); await wait(200); }
  expect(asked()).toBe(before); expect(kept()).toHaveLength(1);
  h().run("stash", "push", "-q", "-m", "from Terminal"); await back();
  await soon(() => expect(kept()).toHaveLength(2)); expect(kept()[0]).toContain("from Terminal");
  h().run("stash", "drop", "-q", "stash@{1}"); await back();
  await soon(() => expect(kept()).toHaveLength(1)); expect(kept()[0]).toContain("from Terminal");
});
