// A failed page check as a task, as a person meets it: the panel, the dialog, and what is remembered. Board, Files and the shell are
// stood in for at `mini`; everything between is the real thing.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, unknown>();
const m = vi.hoisted(() => ({ look: false, context: { workspace: "w1", account: null as string | null }, on: {} as Record<string, (e: unknown) => void> }));
const at = (k: string, ws?: string) => `${ws}|${k}`;
const send = vi.fn(), cap = vi.fn(), openView = vi.fn(), toastError = vi.fn();
vi.mock("../../mini", () => ({ mini: {
  collab: { teamScope: () => ({ capabilities: { canWrite: !m.look } }) }, get context() { return m.context; }, app: { id: "dev.mini.browser" }, intents: { send }, cap, ui: { openView, toastError, toast: vi.fn() },
  on: (e: string, f: (x: unknown) => void) => { m.on[e] = f; return () => {}; },
  kv: {
    get: async (k: string, ws?: string) => store.get(at(k, ws)), set: async (k: string, v: unknown, ws?: string) => { store.set(at(k, ws), structuredClone(v)); }, delete: async (k: string, ws?: string) => { store.delete(at(k, ws)); },
    getPrefix: async (p: string, _n: number, ws?: string) => [...store].filter(([k]) => k.startsWith(at(p, ws))).map(([k, value]) => ({ key: k.slice(at("", ws).length), value })),
  },
}, standalone: false, viewInstance: () => "v1", viewParams: () => ({}), ready: async () => ({}) }));
const quietToast = vi.fn();
vi.mock("../../live", async () => { const { signal } = await import("@preact/signals"); return { quietToast, prompts: signal([]), settlePrompt: vi.fn() }; });
vi.mock("../../pages", async () => { const { signal } = await import("@preact/signals"); return { pages: signal({}), evalIn: vi.fn(), ensurePage: vi.fn(), navigate: vi.fn(), webviewIdOf: () => undefined, onPageClosed: vi.fn() }; });
vi.mock("../../tabActions", () => ({ activate: vi.fn(), closeTab: vi.fn(), openTab: vi.fn(), copyAndToast: vi.fn() }));
vi.mock("../../ui/LoginOffer", () => ({ LoginOfferPanel: () => null }));

const C = await import("../checks"), T = await import("../task");
const { offers } = await import("../run");
const { CheckPanel } = await import("./CheckViews");
type Last = import("../core/store").LastRun;

const PNG = "UElD", ID = "tsk_7";
const check = { v: 1 as const, id: "c1", name: "Sign up", at: 1, blanks: [], steps: [{ id: "s1", do: "open" as const, url: "https://shop.example/" }] };
const last = (by: Partial<Last> = {}): Last => ({ ok: false, at: 1000, ms: 5, said: "Failed at step 1: gone", steps: [{ id: "s1", say: "Open shop.example", state: "failed", ms: 5 }], errors: [], errorsKnown: true, hasPicture: true, ...by });
const passed = (by: Partial<Last> = {}) => last({ ok: true, at: 2000, said: "Passed in 1 s, 1 step", steps: [{ id: "s1", say: "Open shop.example", state: "passed", ms: 5 }], hasPicture: false, ...by });
const board = { ok: true, status: "ok", handler: "dev.mini.teamboard/teamboard.task.create.v1", output: { task: { id: ID } } };
const taskKey = "browser.pageChecks.task.c1";
const kept = (ws = "w1") => store.get(at(taskKey, ws));

let root: HTMLDivElement;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 15)); });
const result = async (l: Last) => { await act(async () => { C.runs.value = { c1: { facts: [l], last: l } }; }); await settle(); };
const show = async (l: Last = last()) => {
  store.set(at("browser.pageChecks.picture.c1", "w1"), { at: 900, mime: "image/jpeg", data: PNG, w: 4, h: 3 });
  C.checks.value = [check]; C.loaded.value = "ready"; C.panel.value = { view: "check", id: "c1" };
  C.runs.value = { c1: { facts: [l], last: l } };
  await act(async () => { render(h(CheckPanel, { id: "c1" }), root); });
  await settle();
};
const buttons = () => [...document.querySelectorAll<HTMLElement>("button,[role=menuitem]")];
const find = (text: string) => buttons().find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text);
const press = async (text: string) => { const b = find(text); if (!b) throw new Error(`No “${text}”: ${buttons().map((x) => x.textContent || x.getAttribute("aria-label")).join(", ")}`); await act(async () => { b.click(); }); await settle(); };
const dialog = () => document.querySelector<HTMLElement>(".mini-dialog");
const type = async (sel: string, v: string) => { await act(async () => { const el = dialog()?.querySelector<HTMLInputElement>(sel); if (!el) throw new Error(sel); el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const held = <V,>() => { let go: (v: V) => void = () => {}, fail: (e: unknown) => void = () => {}; const p = new Promise<V>((a, b) => { go = a; fail = b; }); return { p, go, fail }; };
const sent = () => send.mock.calls[0]?.[0] as { intent: string; data: { title: string; notes: string } };

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  store.clear(); m.look = false; m.context = { workspace: "w1", account: null };
  for (const f of [send, cap, openView, toastError, quietToast]) f.mockReset();
  send.mockResolvedValue(board);
  cap.mockImplementation(async (_c: string, _o: string, a: { action: string; input: { name: string } }) => ({ status: "ok", output: a.action === "files.picture.keep.v1" ? { path: `Pictures/${a.input.name}`, name: a.input.name, bytes: 3 } : { comment: { id: "cmt_1" } } }));
  T.taskAsk.value = null; T.waiting.value = {}; T.saying.value = {}; C.tasks.value = {}; offers.value = {};
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.querySelectorAll(".mini-dialog,.mini-menu").forEach((e) => { e.remove(); }); });

describe("adding a task for a failure", () => {
  it("is offered for a failure alone, not for a run that passed or was stopped", async () => {
    await show(passed()); expect(find("Add a task…")).toBeUndefined();
    await result(last({ stopped: true, said: "Stopped at step 1" })); expect(find("Add a task…")).toBeUndefined();
    await result(last()); expect(find("Add a task…")).toBeDefined();
  });

  it("shows what goes, sends nothing before Add task, then exactly that, and remembers it", async () => {
    await show();
    await press("Add a task…");
    expect(send).not.toHaveBeenCalled(); expect(cap).not.toHaveBeenCalled();
    expect(dialog()?.querySelector<HTMLInputElement>("input.inp")?.value).toBe("“Sign up” fails at step 1: gone");
    expect(dialog()?.textContent).not.toContain("Everyone who sees the board");
    await type("textarea", "Since Monday");
    const shown = dialog()?.querySelector(".pc-report")?.textContent;
    expect(shown).toMatch(/Picture: Pictures\/Sign up, step 1 .+\.jpg in Files$/);
    await press("Add task");
    expect(sent()).toEqual({ intent: "create.task", data: { title: "“Sign up” fails at step 1: gone", notes: `Since Monday\n\n${shown}` } });
    expect(cap).toHaveBeenCalledWith("actions.invoke", "invoke", expect.objectContaining({ action: "files.picture.keep.v1", input: { name: expect.stringMatching(/^Sign up, step 1 /), mediaType: "image/jpeg", data: PNG } }));
    expect(dialog()).toBeNull();
    expect(kept()).toEqual({ id: ID, title: "“Sign up” fails at step 1: gone", at: expect.any(Number), failedAt: "Failed at step 1: gone" });
    expect(root.textContent).toContain("Task: “Sign up” fails at step 1: gone");
    expect(find("Add a task…")).toBeUndefined();
    await press("Open the task “Sign up” fails at step 1: gone");
    expect(openView).toHaveBeenCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: ID } });
  });

  it("says who sees it in a team workspace", async () => {
    m.context = { workspace: "ws_team", account: "acct_1" };
    await show(last({ hasPicture: false })); await press("Add a task…");
    expect(dialog()?.textContent).toContain("Everyone who sees the board sees it.");
    expect(dialog()?.textContent).not.toContain("Add the picture");
  });

  it("goes without the picture when its box is cleared, and never without a title", async () => {
    await show(); await press("Add a task…");
    await type("input.inp", "  ");
    expect((find("Add task") as HTMLButtonElement).disabled).toBe(true);
    await type("input.inp", "Fix it");
    await act(async () => { dialog()?.querySelector<HTMLInputElement>("input[type=checkbox]")?.click(); });
    await press("Add task");
    expect(cap).not.toHaveBeenCalled();
    expect(sent().data.title).toBe("Fix it"); expect(sent().data.notes).not.toMatch(/picture/i);
  });

  it("a second press while it goes adds nothing twice", async () => {
    const w = held<typeof board>(); send.mockReturnValue(w.p);
    await show(last({ hasPicture: false })); await press("Add a task…");
    await act(async () => { find("Add task")?.click(); find("Add task")?.click(); void T.addCheckTask("x", "", false); });
    await settle();
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(dialog()).not.toBeNull();
    w.go(board); await settle();
    expect(dialog()).toBeNull();
  });

  it("says why Files can't keep the picture, and goes on without it", async () => {
    cap.mockRejectedValue({ code: "not_found", message: "No installed app provides files.picture.keep.v1 here." });
    await show(); await press("Add a task…"); await press("Add task");
    expect(send).not.toHaveBeenCalled();
    expect(dialog()?.textContent).toContain("Couldn't keep the picture in Files. The Files app is not installed, is switched off or needs an update.");
    await press("Add without the picture");
    expect(sent().data.notes).not.toMatch(/picture/i); expect(kept()).toMatchObject({ id: ID });
  });

  it("a picture that is kept already is not kept twice when the task is tried again", async () => {
    send.mockRejectedValueOnce(new Error("gone"));
    await show(); await press("Add a task…"); await press("Add task");
    expect(dialog()?.textContent).toContain("Mini couldn't confirm that the task was added.");
    expect(kept()).toBeUndefined();
    await press("Add task");
    expect(cap).toHaveBeenCalledTimes(1); expect(send).toHaveBeenCalledTimes(2); expect(kept()).toBeDefined();
  });

  it.each([
    ["cancelled", { ok: false, status: "cancelled" }, null],
    ["denied", { ok: false, status: "denied", error: { message: "One of your rules said no." } }, "One of your rules said no."],
    ["none", { ok: false, status: "none" }, "Couldn't add the task."],
  ])("%s: nothing is remembered and the dialog stays", async (_, answer, says) => {
    send.mockResolvedValue(answer);
    await show(last({ hasPicture: false })); await press("Add a task…"); await press("Add task");
    expect(kept()).toBeUndefined();
    expect(dialog()?.querySelector(".mini-error-note")?.textContent ?? null).toBe(says);
    expect((find("Add task") as HTMLButtonElement).disabled).toBe(false);
  });

  it("a rule that asks first: said, not remembered as added, and not offered again for this failure", async () => {
    send.mockResolvedValue({ ok: false, status: "pending" });
    await show(last({ hasPicture: false })); await press("Add a task…"); await press("Add task");
    expect(dialog()).toBeNull(); expect(kept()).toBeUndefined();
    expect(root.textContent).toContain("The task is waiting for your answer in Requests."); expect(find("Add a task…")).toBeUndefined();
    await result(last({ at: 3000, hasPicture: false })); expect(find("Add a task…")).toBeDefined();
  });

  it("another app that takes the task: its title alone, nothing to open, let go once the check passes", async () => {
    send.mockResolvedValue({ ...board, handler: "acme.tasks/acme.add.v1" });
    await show(last({ hasPicture: false })); await press("Add a task…"); await press("Add task");
    expect(kept()).not.toHaveProperty("id"); expect(root.textContent).toContain("Task: “Sign up” fails"); expect(buttons().some((b) => b.textContent === "Open")).toBe(false);
    await act(async () => { await C.keepRun("c1", { ok: true, said: "Passed", ms: 1, steps: [], repairs: [], kept: {} }, { errors: [], shot: null }); });
    expect(kept()).toBeUndefined(); expect(root.textContent).not.toContain("Task:"); expect(root.textContent).not.toContain("passes again");
  });

  it("another task is offered in More only when it fails at another place", async () => {
    C.tasks.value = { c1: { id: ID, title: "T", at: 1, failedAt: "Failed at step 1: gone" } };
    await show(); await press("More");
    expect(find("Rename…")).toBeDefined(); expect(find("Add another task…")).toBeUndefined();
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); await settle();
    await result(last({ at: 3000, said: "Failed at step 1: too slow" }));
    expect(root.textContent).toContain("Task: T"); expect(find("Add a task…")).toBeUndefined();
    if (!find("Add another task…")) await press("More");
    await press("Add another task…");
    expect(dialog()?.querySelector<HTMLInputElement>("input.inp")?.value).toBe("“Sign up” fails at step 1: too slow");
  });
});

describe("what changes meanwhile", () => {
  it("a result that is no longer the last one stops the dialog", async () => {
    await show(); await press("Add a task…");
    await result(passed());
    expect(dialog()?.textContent).toContain(T.STALE.again); expect((find("Add task") as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { await T.addCheckTask("x", "", false); });
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ["the workspace changes", () => { m.context = { workspace: "w2", account: null }; C.checks.value = []; C.runs.value = {}; }, "gone"],
    ["the check is deleted", () => { C.checks.value = []; }, "gone"],
    ["it is run again", () => { C.runs.value = { c1: { facts: [], last: last({ at: 5000 }) } }; }, "again"],
    ["the panel is put away", () => { render(null, root); }, "closed"],
  ] as const)("while the picture is kept %s: no task is added, and it says so", async (_, change, why) => {
    const w = held<unknown>(); cap.mockReturnValue(w.p);
    await show(); await press("Add a task…"); await press("Add task");
    await act(async () => { change(); });
    w.go({ status: "ok", output: { path: "Pictures/a.jpg" } }); await settle();
    expect(send).not.toHaveBeenCalled();
    expect(quietToast.mock.calls.flat().concat(dialog()?.textContent).join()).toContain(T.STALE[why]);
    expect([...store.keys()].filter((k) => k.includes(".task."))).toEqual([]);
  });

  it.each([
    ["workspace", () => { m.context = { workspace: "w2", account: null }; }],
    ["check", () => { C.checks.value = []; }],
  ])("a task that arrives after the %s went is remembered nowhere", async (_, change) => {
    const w = held<typeof board>(); send.mockReturnValue(w.p);
    await show(last({ hasPicture: false })); await press("Add a task…"); await press("Add task");
    await act(async () => { change(); });
    w.go(board); await settle();
    expect([...store.keys()].filter((k) => k.includes(".task."))).toEqual([]); expect(C.tasks.peek()).toEqual({});
    expect(quietToast).not.toHaveBeenCalled();
  });

  it("deleting takes the task away, Undo brings it back, and a copy or a file never has it", async () => {
    C.tasks.value = { c1: { id: ID, title: "T", at: 1, failedAt: "x" } }; store.set(at(taskKey, "w1"), C.tasks.value.c1);
    await show();
    await C.duplicate(check);
    expect([...store.keys()].filter((k) => k.includes(".task."))).toHaveLength(1);
    quietToast.mockClear();
    await act(async () => { await C.remove(check); });
    expect(kept()).toBeUndefined(); expect(C.tasks.peek()).toEqual({});
    await act(async () => { (quietToast.mock.calls[0]?.[1] as { run(): void } | undefined)?.run(); }); await settle();
    expect(kept()).toMatchObject({ id: ID }); expect(C.tasks.peek().c1).toMatchObject({ id: ID });
  });

  it("is read from this workspace's storage, field by field", async () => {
    store.set(at("browser.pageChecks.item.c1", "w1"), check); store.set(at("browser.pageChecks.item.c2", "w1"), { ...check, id: "c2" });
    store.set(at(taskKey, "w1"), { id: ID, title: "T", at: 1, failedAt: "x", extra: 1 }); store.set(at("browser.pageChecks.task.c2", "w1"), { title: 5 }); store.set(at("browser.pageChecks.task.c3", "w2"), { title: "Not here" });
    await C.loadChecks();
    expect(C.tasks.peek()).toEqual({ c1: { id: ID, title: "T", at: 1, failedAt: "x" } });
  });
});

describe("when it passes again", () => {
  const comments = () => cap.mock.calls.filter((c) => (c[2] as { action: string }).action === "teamboard.task.comment.v1");
  const remembered = async (l = passed()) => { C.tasks.value = { c1: { id: ID, title: "T", at: 1, failedAt: "Failed at step 1: gone" } }; store.set(at(taskKey, "w1"), C.tasks.value.c1); await show(l); };

  it("says so on the task on the press alone, once, and lets the task go", async () => {
    await remembered();
    expect(root.textContent).toContain("This passes again."); expect(cap).not.toHaveBeenCalled();
    await act(async () => { find("Say so on the task")?.click(); find("Say so on the task")?.click(); }); await settle();
    expect(comments()).toHaveLength(1);
    expect(comments()[0]?.[2]).toMatchObject({ input: { id: ID, body: expect.stringMatching(/^The page check “Sign up” passes again\. It ran on .+\.$/) } });
    expect(root.textContent).toContain("Said on the task."); expect(find("Say so on the task")).toBeUndefined(); expect(kept()).toBeUndefined();
    await result(last({ at: 3000 }));
    expect(root.textContent).not.toContain("Said on the task."); expect(find("Add a task…")).toBeDefined();
  });

  it("put away, it is not offered again and nothing is said", async () => {
    await remembered(); await press("Leave the task as it is");
    expect(kept()).toBeUndefined(); expect(comments()).toEqual([]); expect(root.textContent).not.toContain("passes again");
  });

  it("waits while a better way to find a step is offered", async () => {
    offers.value = { c1: [{ stepId: "s1", say: "Changed", target: {} as never }] };
    await remembered(); expect(find("Say so on the task")).toBeUndefined();
    await act(async () => { offers.value = {}; }); await settle(); expect(find("Say so on the task")).toBeDefined();
  });

  it.each([
    [{ code: "not_found", message: "No installed app provides teamboard.task.comment.v1 here." }, "The Board app is not installed, is switched off or needs an update."],
    [{ code: "not_found", message: "That task is no longer on your personal board." }, "That task is no longer on the board."],
    [{ code: "forbidden", message: "x" }, "Your access to this board is view only."],
    [{ code: "denied_by_rule" }, "One of your rules blocks this. You can change it in Settings, under Trust."],
    [{ code: "request_denied" }, "You said no to it."],
    [{ code: "upstream_error", message: "tcp" }, "The board could not be reached. Check your connection, then try again."],
    [new Error("boom"), "Mini couldn't confirm that it was said. Look at the task before trying again."],
  ])("%o in plain words, and the task stays remembered", async (e, says) => {
    cap.mockRejectedValue(e);
    await remembered(); await press("Say so on the task");
    expect(root.querySelector(".mini-error-note")?.textContent).toBe(`Couldn't say so on the task. ${says}`);
    expect(kept()).toBeDefined(); expect(find("Say so on the task")).toBeDefined();
  });

  it("a workspace switched meanwhile: the old one's task is let go, the new one's is not touched", async () => {
    const w = held<unknown>(); cap.mockReturnValue(w.p);
    await remembered(); await press("Say so on the task");
    await act(async () => { m.context = { workspace: "w2", account: null }; C.tasks.value = { c1: { id: "tsk_other", title: "Other", at: 1, failedAt: "x" } }; }); store.set(at(taskKey, "w2"), C.tasks.peek().c1);
    w.go({ status: "ok", output: {} }); await settle();
    expect(kept("w1")).toBeUndefined(); expect(kept("w2")).toBeDefined(); expect(C.tasks.peek().c1?.id).toBe("tsk_other");
  });
});

it("offers no task to somebody who may only look at the team's Board", async () => {
  m.look = true;
  await show();
  expect(find("Add a task…")).toBeUndefined();
});
