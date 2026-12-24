// @vitest-environment happy-dom
// Files for each branch, setting changes aside there, and Where you left off, in a folder that is not in git and holds two projects
// that are: each is of the project of the file in front. Both projects have a branch called main. Real git (gitHost.ts).
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/App";
import { readWork, workKey } from "../src/lastWork";
import { WORKSPACE } from "../src/paths";
import { gitHost, refusal } from "./gitHost";

type Host = ReturnType<typeof gitHost>;
const mocks = vi.hoisted(() => ({
  all: null as unknown as Host, repos: {} as Record<string, Host>, kv: new Map<string, unknown>(), watched: [] as string[],
  send: vi.fn(), settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(),
}));
/** The host's own rule: the folder that is named, else the workspace folder, and that one is not in git. */
const of = (o: { repo?: string } = {}): Host => {
  const h = mocks.repos[(o.repo ?? "").replace(`${WORKSPACE}/`, "").replace(`${mocks.all.dir}/`, "")];
  if (!h) throw refusal("not_found", "that folder is not inside a git repository", { reason: "not_a_repository" });
  return h;
};
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  get fs() {
    const { fs } = mocks.all;
    return { ...fs, watch: async (p: string) => { mocks.watched.push(p); return () => {}; },
      list: async (p: string) => readdirSync(join(mocks.all.dir, p.replace(WORKSPACE, "")), { withFileTypes: true }).map((e) => ({ name: e.name, path: e.name, kind: e.isDirectory() ? "dir" : "file", size: 1, mtime: 1 })) };
  },
  get settings() { return mocks.settings; },
  git: {
    status: async (o?: object) => of(o).git.status(), diff: async (o?: object) => of(o).git.diff(o), log: async (o?: object) => of(o).git.log(o),
    stashList: async (o?: object) => of(o).free("stash", "list", "--format=%H%x1f%s%x1f%ct").split("\n").filter(Boolean).map((l) => l.split("\x1f")).map(([sha = "", said = "", at]) => ({ sha, branch: /^(?:WIP on|On) ([^:]+):/i.exec(said)?.[1] ?? null, message: null, at: Number(at) * 1000 })),
    commitInfo: async (o: { repo?: string; rev: string }) => ({ parents: [], files: of(o).run("diff", "--name-only", `${o.rev}^1`, o.rev).split("\n").filter(Boolean).map((path) => ({ path, status: "modified", additions: 1, deletions: 1, binary: false })) }),
    branches: async (o?: object) => {
      const h = of(o), current = h.run("symbolic-ref", "--quiet", "--short", "HEAD").trim();
      return { current, branches: h.run("for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n").filter(Boolean).map((name) => ({ name, head: "", upstream: null, current: name === current, remote: false, at: 1, subject: "" })) };
    },
  },
  kv: {
    get: async (k: string) => structuredClone(mocks.kv.get(k)), set: async (k: string, v: unknown) => { mocks.kv.set(k, structuredClone(v)); }, delete: async (k: string) => { mocks.kv.delete(k); },
    list: async (head: string) => [...mocks.kv.keys()].filter((k) => k.startsWith(head)),
  },
  context: { workspace: "w" }, handle: () => () => {}, view: { params: undefined }, intents: { send: mocks.send },
  ui: { setTitle: () => {}, toast: () => {}, toastError: () => {} },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
} }));
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));
vi.setConfig({ testTimeout: 40_000 });
const soon = (fn: () => unknown) => vi.waitFor(fn, { timeout: 8_000 });

let root: HTMLDivElement;
const mount = async (settings: Record<string, unknown>) => { mocks.settings = settings; root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); };
const wait = async (ms: number) => { for (let t = 0; t < ms; t += 25) await act(async () => { await new Promise((r) => setTimeout(r, 25)); }); };
const tabs = () => [...root.querySelectorAll(".tab")].map((t) => t.getAttribute("title"));
const front = () => root.querySelector('.tab[data-on="true"]')?.getAttribute("title");
const click = async (el: HTMLElement | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { el?.click(); }); };
const open = async (path: string) => {
  const dir = path.split("/")[0];
  if (!root.querySelector(`.trow[title="${path}"]`)) { await click(root.querySelector<HTMLElement>(`.trow[title="${dir}"]`)); await soon(() => expect(root.querySelector(`.trow[title="${path}"]`)).toBeTruthy()); }
  await click(root.querySelector<HTMLElement>(`.trow[title="${path}"]`)); await soon(() => expect(front()).toBe(path)); await wait(300);
};
const back = async () => { await act(async () => { window.dispatchEvent(new Event("focus")); }); };
const line = () => root.querySelector(".ed-ext")?.textContent ?? "";
const button = (name: string) => [...document.querySelectorAll<HTMLElement>("button")].find((x) => x.textContent === name || x.getAttribute("aria-label") === name);
const kept = () => (readWork(mocks.kv.get(workKey("w"))).branches ?? []).map((s) => [s.name, s.files.map((f) => f.path)]);

beforeEach(() => {
  localStorage.clear(); mocks.heard.clear(); mocks.kv.clear(); mocks.watched.length = 0; mocks.send.mockReset().mockResolvedValue({ ok: true });
  mocks.all = gitHost(); mocks.repos = {};
  for (const name of ["api", "web"]) {
    mocks.all.put(`${name}/a.txt`, `${name}\n`); mocks.all.put(`${name}/b.txt`, "b\n");
    const h = gitHost(join(mocks.all.dir, name)); mocks.repos[name] = h;
    h.run("init", "-q", "-b", "main"); h.commit(); h.run("switch", "-qc", "side"); h.put("s.txt", "s\n"); h.commit("side"); h.run("switch", "-q", "main");
  }
});
afterEach(() => { act(() => render(null, root)); root.remove(); mocks.all.end(); });

it("keeps the files of each project's branches apart, though both have the same names", async () => {
  await mount({ labsBranchWork: true }); await soon(() => expect(root.querySelector('.trow[title="api"]')).toBeTruthy());
  await open("web/b.txt"); await open("api/a.txt");
  await soon(() => expect(root.querySelector(".ed-branch")?.textContent).toBe("api, main"));
  expect(mocks.watched).toContain(`${WORKSPACE}/api/.git`);
  await wait(1100);
  expect(kept()).toEqual(expect.arrayContaining([["api:main", ["api/a.txt"]], ["web:main", ["web/b.txt"]]]));
  // On to another branch in api, and a file there; web is where it was.
  mocks.repos.api?.run("switch", "-q", "side"); await back();
  await soon(() => expect(root.querySelector(".ed-branch")?.textContent).toBe("api, side"));
  await click(root.querySelector<HTMLElement>('.tab[title="api/a.txt"] .x')); await wait(300);
  mocks.repos.api?.run("switch", "-q", "main"); await open("api/b.txt"); await back();
  await soon(() => expect(line()).toContain("api is on main now. Reopen the file you had here? The other open file of api closes until it is back on side."));
  await click(button("Reopen"));
  await soon(() => expect(tabs()).toEqual(expect.arrayContaining(["api/a.txt", "web/b.txt"])));
  expect(tabs()).not.toContain("api/b.txt"); // of this project, and not of this branch
  // The other project coming to the front is no change of branch.
  await click(root.querySelector<HTMLElement>('.tab[title="web/b.txt"] .name'));
  await soon(() => expect(root.querySelector(".ed-branch")?.textContent).toBe("web, main"));
  await wait(300);
  expect(line()).toBe("");
});

it("puts the command that changes the branch in the project's own folder", async () => {
  await mount({ labsBranchWork: true }); await soon(() => expect(root.querySelector('.trow[title="web"]')).toBeTruthy());
  await open("web/a.txt");
  await soon(() => expect(root.querySelector(".ed-branch")?.textContent).toBe("web, main"));
  await click(root.querySelector<HTMLElement>(".ed-branch"));
  expect(document.querySelector(".ed-lastrun-note")?.textContent).toContain("web is on main.");
  await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((e) => e.textContent?.startsWith("side")));
  expect(mocks.send).toHaveBeenCalledWith({ intent: "open.terminal", data: { cwd: `${WORKSPACE}/web`, command: "git switch side" } });
});

it("offers what was set aside in this project on this branch, and only there", async () => {
  const { api } = mocks.repos;
  api?.put("a.txt", "mine\n"); execFileSync("git", ["-C", api?.dir ?? "", "-c", "user.name=t", "-c", "user.email=t@t", "stash", "-q"]); api?.run("switch", "-q", "side");
  await mount({ labsBranchWork: true }); await soon(() => expect(root.querySelector('.trow[title="web"]')).toBeTruthy());
  await open("web/a.txt"); await soon(() => expect(root.querySelector(".ed-branch")?.textContent).toBe("web, main"));
  await open("api/a.txt"); await soon(() => expect(root.querySelector(".ed-branch")?.textContent).toBe("api, side"));
  await wait(200); expect(line()).toBe("");
  api?.run("switch", "-q", "main"); await back();
  await soon(() => expect(line()).toContain("api is on main now. You set 1 file aside here. Bring it back?"));
});

it("says where you left off with the changes of that project, and which one it is", async () => {
  mocks.repos.web?.put("b.txt", "changed\n");
  const ago = Date.now() - 24 * 3600_000;
  mocks.kv.set(workKey("w"), { used: ago, edit: { path: "web/a.txt", line: 1, column: 1, at: ago } });
  mocks.kv.set("mini.editor.open.v1:w", { tabs: ["web/a.txt"], active: "web/a.txt" });
  await mount({ labsCodeLeftOff: true });
  await soon(() => expect(root.querySelector(".leftoff")?.textContent).toContain("Not committed1 file in web on main: b.txt"));
  await click(button("Ask the Agent to catch me up"));
  await soon(() => expect(mocks.send).toHaveBeenCalled());
  const said = JSON.stringify(mocks.send.mock.lastCall?.[0]);
  expect(said).toContain("Project: web"); expect(said).toContain("web/b.txt"); expect(said).toContain("+changed");
});
