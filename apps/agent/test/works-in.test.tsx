// @vitest-environment happy-dom
// A chat tied to another project works there, so what it names opens there (core/worksIn.ts): a file in an answer, in a run's
// changes and in what it read, a note its run made. Where the window is there already, nothing is named and the window stays put.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { goesToLine, fileElsewhere, worksElsewhere } from "../src/core/worksIn";
import { copyChatLink } from "../src/ui/export";
import { openMade } from "../src/ui/MadeRow";
import { Markdown } from "../src/ui/markdown";
import { installFileOpen, openFileAt, openFileHere } from "../src/ui/openPlace";
import { StepRow } from "../src/ui/parts";
import { openFoundNote } from "../src/ui/sidebar";
import { installToTerminal } from "../src/ui/toTerminal";
import { WhereFrom } from "../src/ui/WhereFrom";
import { GoesTo, WorksIn } from "../src/ui/WorksIn";

const HOME = "acct_1/ws_home", WORK = "acct_1/ws_work";
/** The window is in Home's project Kitchen; the chat is tied to Work's project Launch. */
const here = { workspace: HOME, project: "prj_kitchen" };
const tied = { project: "Launch", projectId: "prj_launch", projectWorkspace: WORK };
const there = { workspace: WORK, project: "prj_launch" };
const sibling = { project: "Garden", projectId: "prj_garden", projectWorkspace: HOME };
const known = [{ workspace: HOME, workspaceName: "Home", projects: [{ id: "acct_1/prj_kitchen", name: "Kitchen" }] }, { workspace: WORK, workspaceName: "Work", projects: [{ id: "prj_launch", name: "Launch" }] }];

describe("where a chat works", () => {
  it("is named only when the window shows another project or workspace", () => {
    expect(worksElsewhere(tied, here)).toEqual(there);
    expect(worksElsewhere(sibling, here)).toEqual({ workspace: HOME, project: "prj_garden" });
    expect(worksElsewhere({ projectId: "prj_garden" }, here)).toEqual({ workspace: HOME, project: "prj_garden" });
    for (const chat of [undefined, null, {}, { project: "An old label" }]) expect(worksElsewhere(chat, here)).toBeUndefined();
    expect(worksElsewhere(tied, there)).toBeUndefined();
    expect(worksElsewhere(tied, { workspace: WORK, project: "acct_1/prj_launch" })).toBeUndefined();
  });
  it("is not named when Mini could not go there", () => {
    expect(worksElsewhere({ projectId: "a b", projectWorkspace: WORK }, here)).toBeUndefined();
    expect(worksElsewhere({ projectId: "prj_launch", projectWorkspace: "../x" }, here)).toBeUndefined();
    expect(worksElsewhere({ projectId: "prj_launch" }, undefined)).toBeUndefined();
  });
  it("holds for a file by its workspace: two projects of one workspace have the same files", () => {
    expect(fileElsewhere(undefined, tied, here)).toEqual(there);
    expect(fileElsewhere(undefined, sibling, here)).toBeUndefined();
  });
  it("is the run's own for a file it touched, also after the chat moved", () => {
    expect(fileElsewhere({ context: here, skillsContext: there }, {}, here)).toEqual(there);
    expect(fileElsewhere({ context: here }, tied, here)).toBeUndefined();
    expect(fileElsewhere({}, tied, here)).toEqual(there);
  });
  it("is said in words where something goes to the window's project instead", () => {
    expect(goesToLine(tied, here, known)).toBe("Goes to Kitchen, the project you have open");
    expect(goesToLine(tied, { workspace: HOME }, known)).toBe("Goes to Home, the workspace you have open");
    expect(goesToLine(tied, here, null)).toBe("Goes to the project you have open, not to Launch");
    expect(goesToLine({ ...tied, project: undefined }, { workspace: "local:me" }, known)).toBe("Goes to the workspace you have open, not to this chat's project");
    expect(goesToLine(tied, there, known)).toBe("");
    expect(goesToLine({}, here, known)).toBe("");
  });
});

// ---------------------------------------------------------------- on screen

const EDITOR = "dev.mini.editor", FULL = "/home/pat/work/src/a.ts";
let root: HTMLElement, views: Record<string, unknown>[], asked: string[], disk: string[], said: string[], bumps: (() => void)[], stops: (() => void)[];
let state: Record<string, unknown>, context: { workspace: string; project?: string };
const c = {
  get state() { return state; },
  subscribe: (fn: () => void) => { bumps.push(fn); return () => {}; },
  mini: {
    get context() { return context; }, settings: {},
    cap: async (_cap: string, _op: string, { path }: { path: string }) => { asked.push(path); return disk.includes(path) ? { exists: true, kind: "file", size: 1, mtime: 1 } : { exists: false }; },
    invoke: async () => { throw new Error("not asked"); },
    intents: { send: async () => ({ ok: true }) },
    ui: { openView: (v: Record<string, unknown>) => { views.push(v); }, toast: (t: string) => { said.push(t); }, toastError: (t: string) => { said.push(t); } },
  },
} as never;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const link = (i = 0) => root.querySelectorAll<HTMLElement>("[data-file]")[i] as HTMLElement;
const press = async (el: HTMLElement) => { await act(async () => { el.click(); }); await settle(); };
const button = (words: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.includes(words) || b.getAttribute("aria-label")?.startsWith(words));

beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  views = []; asked = []; disk = []; said = []; bumps = []; context = here;
  state = { conv: { id: "c1", title: "Launch plan", items: [{ kind: "run", id: "i1", runId: "r1" }, { kind: "run", id: "i2", runId: "r2" }], ...tied }, convs: [], contexts: null, actions: [{ id: "terminal.run.v1", appId: "dev.mini.terminal" }],
    runs: { r1: { id: "r1", conversationId: "c1", context: here, steps: [] }, r2: { id: "r2", conversationId: "c1", context: here, skillsContext: there, steps: [] } } };
  stops = [installFileOpen(c), installToTerminal(c)];
});
afterEach(async () => { await act(() => render(null, root)); document.body.innerHTML = ""; for (const s of stops) s(); });

describe("a file named in an answer", () => {
  it("opens in the chat's workspace, where Mini goes first, and is not looked for in this one", async () => {
    disk = ["src/a.ts"];
    await act(() => render(<Markdown text="See `src/a.ts:12`" />, root));
    await press(link());
    expect(views).toEqual([{ app: EDITOR, view: "main", params: { path: "src/a.ts", line: 12 }, context: there }]);
    expect(asked).toEqual([]);
  });
  it("opens where its own answer worked: one from before the chat moved opens here", async () => {
    disk = ["src/a.ts"];
    await act(() => render(<><div data-item="i1"><Markdown text="`src/a.ts`" /></div><div data-item="i2"><Markdown text="`src/a.ts`" /></div></>, root));
    await press(link(0));
    await press(link(1));
    expect(views.map((v) => v.context)).toEqual([undefined, there]);
  });
  it("opens here, naming no place, when the window is there or shows another project of that workspace", async () => {
    disk = ["src/a.ts"];
    await act(() => render(<Markdown text="`src/a.ts`" />, root));
    context = there;
    await press(link());
    context = { workspace: WORK, project: "prj_other" };
    await press(link());
    expect(views).toEqual([0, 1].map(() => ({ app: EDITOR, view: "main", params: { path: "src/a.ts", kinFrom: "c1" } })));
  });
  it("opens here by its full path when that file is in this workspace after all", async () => {
    openFileAt(c, FULL);
    await settle();
    disk = [FULL];
    openFileAt(c, FULL, 3);
    await settle();
    expect(views).toEqual([{ app: EDITOR, view: "main", params: { path: FULL }, context: there }, { app: EDITOR, view: "main", params: { path: FULL, line: 3 } }]);
  });
  it("what git lists in this workspace opens here, whatever chat is open", () => {
    openFileHere(c, "src/a.ts");
    expect(views).toEqual([{ app: EDITOR, view: "main", params: { path: "src/a.ts" } }]);
  });
  it("asks the Editor for nothing else when Mini will not open it", async () => {
    const mini = { ...(c as { mini: object }).mini, context: here, invoke: vi.fn(), ui: { openView: () => { throw new Error("no shell"); }, toastError: (t: string) => { said.push(t); } } };
    openFileAt({ state, mini } as never, "src/a.ts");
    await settle();
    expect(mini.invoke).not.toHaveBeenCalled();
    expect(said).toEqual(["Could not open that file from here."]);
  });
});

describe("what a run changed, read and made", () => {
  it("a step's diff opens where the run worked", async () => {
    const step = { id: "s1", kind: "tool", title: "Edit a.ts", status: "ok", action: "editor.write.v1", input: { path: "src/a.ts" }, output: {}, startedAt: 1, diff: { path: "src/a.ts", unified: "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-a\n+b\n", additions: 1, deletions: 1 } };
    const draw = (runId: string) => act(() => render(<StepRow key={runId} step={step as never} c={c} runId={runId} />, root));
    await draw("r2");
    await press(root.querySelector("button.step") as HTMLElement);
    await press(button("Open src/a.ts in Editor") as HTMLElement);
    expect(views).toEqual([{ app: EDITOR, view: "main", params: expect.objectContaining({ path: "src/a.ts" }), context: there }]);
  });
  it("a passage's file and note open where the run read them", async () => {
    const text = "The lease ends on the last day of September next year.", noted = "The landlord keeps the deposit until every key is back.";
    const run = { id: "r2", conversationId: "c1", context: here, skillsContext: there, segments: [], sources: [], status: "done", startedAt: 1, steps: [
      { id: "s1", kind: "tool", title: "Read lease.txt", status: "ok", action: "files.read.v1", input: { path: "docs/lease.txt" }, output: { text }, startedAt: 1 },
      { id: "s2", kind: "tool", title: "Read a note", status: "ok", action: "notes.get.v1", input: { id: "n1" }, output: { note: { id: "n1", title: "Lease", text: noted } }, startedAt: 1 },
    ] };
    state = { ...state, runs: { r2: run } };
    await act(() => render(<WhereFrom c={c} run={run as never} reply={`${text} ${noted}`} chat={{ id: "c1", title: "Launch plan" }} ask={{ kind: "answer" }} item={() => null} onClose={() => {}} />, root));
    await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
    for (const words of ["The lease ends", "The landlord keeps"]) {
      await press(button(words) as HTMLElement);
      await press([...document.querySelectorAll<HTMLButtonElement>(".wf-acts button")].find((x) => x.textContent?.startsWith("Open")) as HTMLElement);
    }
    expect(views.map((v) => v.app)).toEqual([EDITOR, "dev.mini.notes"]);
    expect(views.map((v) => v.context)).toEqual([there, there]);
  });
  it("a file chip goes to another workspace, and stays put for another project of this one", () => {
    const file = (place: object) => ({ key: "file:src/a.ts", app: EDITOR, appName: "Editor", ref: "src/a.ts", title: "a.ts", icon: "file", view: "main" as const, params: { path: "src/a.ts" }, place });
    openMade(c, file(there));
    openMade(c, file({ workspace: HOME, project: "prj_garden" }));
    expect(views.map((v) => v.context)).toEqual([there, undefined]);
  });
  it("a note a run made opens where it was made, from its row in the sidebar", () => {
    const run = { id: "r2", conversationId: "c1", context: here, skillsContext: there, steps: [], sources: [], startedAt: 1, endedAt: 2, files: [{ action: "notes.create.v1", app: "dev.mini.notes", id: "n_mq1abcd", title: "Plan", existed: false, at: 2 }] };
    state = { convs: [{ id: "c1", title: "Launch plan", updatedAt: 1, lastRunId: "r2" }], runs: { r2: run } };
    expect(openFoundNote(c, "found:r2:f0")).toEqual({ done: true });
    context = there;
    openFoundNote(c, "found:r2:f0");
    expect(views).toEqual([{ app: "dev.mini.notes", view: "main", params: { noteId: "n_mq1abcd" }, context: there }, { app: "dev.mini.notes", view: "main", params: { noteId: "n_mq1abcd" } }]);
  });
});

describe("a command in an answer", () => {
  it("is not offered to a Terminal in another workspace's folder", async () => {
    const draw = () => act(() => render(<Markdown text={"```sh\nnpm test\n```"} />, root));
    await draw();
    expect(button("Put in Terminal")).toBeUndefined();
    context = there;
    await act(async () => { for (const b of bumps) b(); });
    expect(button("Put in Terminal")).toBeDefined();
  });
});

describe("in view", () => {
  it("the chat's project is in its head only when the window shows another", async () => {
    await act(() => render(<WorksIn c={c} chat={tied} />, root));
    expect(root.textContent).toBe("Works in Launch");
    expect(root.querySelector(".ag-works-in")?.getAttribute("title")).toBe("This chat works in Launch, not in the project you have open");
    context = there;
    await act(() => render(<WorksIn c={c} chat={{ ...tied }} />, root));
    expect(root.textContent).toBe("");
  });
  it("Send to… says where it goes, by name once the names are known", async () => {
    const loadContexts = vi.fn(async () => { state = { ...state, contexts: known }; for (const b of [...bumps]) b(); });
    const host = Object.defineProperties({ loadContexts }, Object.getOwnPropertyDescriptors(c));
    const onResize = vi.fn();
    await act(() => render(<GoesTo c={host as never} chatId="c1" onResize={onResize} />, root));
    await settle();
    expect(loadContexts).toHaveBeenCalledTimes(1);
    expect(root.textContent).toBe("Goes to Kitchen, the project you have open");
    expect(onResize.mock.calls.length).toBeGreaterThan(1);
  });
  it("Send to… says nothing, and asks for no names, when the chat works here", async () => {
    const loadContexts = vi.fn();
    context = there;
    await act(() => render(<GoesTo c={Object.defineProperties({ loadContexts }, Object.getOwnPropertyDescriptors(c)) as never} chatId="c1" onResize={() => {}} />, root));
    expect(root.textContent).toBe("");
    expect(loadContexts).not.toHaveBeenCalled();
  });
});

it("a link to the chat names the workspace the chat is kept in, not the one it works in", async () => {
  const writeText = vi.fn(async (_: string) => {});
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  await copyChatLink(c, "c1");
  vi.unstubAllGlobals();
  expect(writeText).toHaveBeenCalledWith(`ai://chat/c1?ws=${HOME}`);
});
