// @vitest-environment happy-dom
// Putting a handoff's tasks on the Board, in the view: what is offered to whom, what is said before the press, and what everyone reads after.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CollabScope } from "@mini/types";
import type { DebriefPlatform } from "../src/session/debrief";
import { PERSONAL, portal, scopeOf } from "./teamRoom";

const h = vi.hoisted(() => ({
  collab: undefined as unknown, here: true, fail: "", tasks: [] as { id: string; title: string; notes: string; assignee?: string; columnId: string }[],
  hold: null as null | Promise<void>, opened: [] as unknown[], did: [] as unknown[], toasts: [] as string[], look: () => {},
}));
vi.mock("@mini/sdk", async (original) => {
  const real = await original<typeof import("@mini/sdk")>();
  const over: Record<string, unknown> = {
    kv: { get: async () => undefined, set: async () => {} },
    actions: { list: async () => (h.here ? [{ id: "teamboard.tasks.list.v1" }, { id: "teamboard.task.create.v1" }] : []) },
    call: async (action: string, input: Record<string, string>) => {
      if (action === "teamboard.tasks.list.v1") return { board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: structuredClone(h.tasks) };
      await h.hold;
      if (h.fail) throw Object.assign(new Error("no"), { code: h.fail });
      const task = { id: `tsk_${h.tasks.length + 1}`, title: input.title, notes: input.notes, ...(input.assignee ? { assignee: input.assignee } : {}), columnId: "todo" };
      h.tasks.push(task);
      return { task };
    },
    activeInterval: (f: () => void) => { h.look = f; f(); return () => {}; },
    ui: { openView: (v: unknown) => { h.opened.push(v); }, toastError: (t: string) => { h.toasts.push(t); } },
    shared: { did: (...a: unknown[]) => { h.did.push(a); }, show: () => {}, onInfo: () => () => {} },
  };
  return { ...real, mini: new Proxy(real.mini, { get: (t, k) => (k === "collab" ? h.collab : typeof k === "string" && k in over ? over[k] : Reflect.get(t, k)) }) };
});
const { Debrief } = await import("../src/ui/Debrief");
const { useHandoffs } = await import("../src/ui/useHandoffs");
const { openHandoffTeam } = await import("../src/session/handoffTeam");
const { boardOf } = await import("../src/session/handoffBoard");
const { mini } = await import("@mini/sdk");

const CONTENT = { title: "Friday notes", summary: [], questions: [], tasks: [{ id: "t1", text: "Write the runbook", for: "Priya Rao", forId: "usr_priya" }, { id: "t2", text: "Book the room" }, { id: "t3", text: "Call the vendor", for: "Lee" }] };
const platform = { now: () => 0, newId: () => "d1", after: () => () => {}, canRecord: () => true, startRecording: async () => { throw new Error("no"); }, projects: async () => [], members: async () => [], createItem: async () => { throw new Error("no"); } } as DebriefPlatform;
let root: HTMLElement, net: ReturnType<typeof portal>;
const settled = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const App = () => <main class="voice"><Debrief platform={platform} handoffs={useHandoffs()} /></main>;
const show = async (scope: CollabScope = scopeOf("Sam")) => { h.collab = net.collab(scope); await act(() => render(<App />, root)); await settled(); await press("Friday notes"); };
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error(`missing in ${document.body.textContent}`); return v; };
const nameOf = (b: Element) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim();
const button = (text: string, within: ParentNode = document) => [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => nameOf(b).includes(text));
const press = async (text: string, within?: ParentNode) => { const b = must(button(text, within)); b.focus(); await act(() => b.click()); await settled(); };
const kim = async () => must(await openHandoffTeam(net.collab(scopeOf("Kim"))));
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const lines = () => [...root.querySelectorAll(".ho-items > .ho-item")].map((li) => li.textContent);
const said = () => root.textContent ?? "";

beforeEach(async () => { root = document.createElement("div"); document.body.append(root); net = portal(); Object.assign(h, { here: true, fail: "", tasks: [], hold: null, opened: [], did: [], toasts: [] }); await (await kim()).share("k1", CONTENT); });
afterEach(async () => { await act(() => render(null, root)); document.body.textContent = ""; });

it("shows the words, for whom and where, sends nothing before the press, and then only what is ticked", async () => {
  await show();
  await press("Put on the Board…");
  const text = must(dialog()).textContent ?? "";
  for (const words of ["Write the runbookFor Priya Rao", "Book the roomFor nobody yet", "Call the vendorFor nobody yet. The task says it is for “Lee”.", "the Board in Design", "“Friday notes”, and a link back to it"]) expect(text).toContain(words);
  expect([h.tasks.length, net.rows.size]).toEqual([0, 1]);
  await act(() => must(dialog()?.querySelectorAll<HTMLInputElement>("input")[2]).click());
  await press("Put 2 on the Board");
  expect(dialog()).toBeNull();
  expect(h.tasks.map((t) => [t.title, t.assignee])).toEqual([["Write the runbook", "user:usr_priya"], ["Book the room", undefined]]);
  expect(lines()).toEqual([expect.stringContaining("You put this on the Board"), expect.stringContaining("You put this on the Board"), expect.stringContaining("Take this")]);
  expect(root.querySelector('.ho-page > [role="status"]')?.textContent).toBe("2 tasks are on the Board.");
  expect(h.did).toEqual([["put tasks on the Board", expect.objectContaining({ key: "h~usr_kim~k1" })]]);
  await press("Open “Write the runbook” on the Board");
  expect(h.opened).toEqual([{ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_1" } }]);
});

it("says done when the Board does, for whoever reads it, and the last button gone leaves the keyboard on the page", async () => {
  const other = await kim();
  await other.take("h~usr_kim~k1", "t1"); await other.finish("h~usr_kim~k1", "t1", true); await other.take("h~usr_kim~k1", "t2");
  await show();
  await press("Put on the Board…");
  // Only the one that is nobody's: not Kim's, and not what is done.
  expect(must(dialog()).textContent).toContain("Put this task on the Board");
  expect(dialog()?.querySelectorAll("li")).toHaveLength(1);
  await press("Put on the Board", must(dialog()));
  expect(h.tasks).toHaveLength(1);
  expect(button("Put on the Board…")).toBeUndefined();
  expect(root.contains(document.activeElement) && document.activeElement !== document.body).toBe(true);
  expect(lines()[2]).not.toContain("Done");
  h.tasks[0].columnId = "done"; await act(() => h.look()); await settled();
  expect(lines()[2]).toContain("Done on the Board");
  await other.finish("h~usr_kim~k1", "t2", true); await settled();
  expect(said()).toContain("Finished");
  h.tasks = []; await act(() => h.look()); await settled();
  expect(lines()[2]).toContain("It is not on the Board any more.");
  await press("Open again here");
  expect(lines()[2]).toContain("Take this");
});

it("keeps the dialog and says why when it did not go; what went before that stays", async () => {
  await show();
  await press("Put on the Board…");
  h.fail = "request_denied";
  await press("Put 3 on the Board");
  expect(must(dialog()).textContent).toContain("That was not allowed, so it is not on the Board.");
  expect(h.did).toEqual([]);
  h.fail = ""; await press("Put 3 on the Board");
  expect(dialog()).toBeNull(); expect(h.tasks).toHaveLength(3);
});

it("a teammate's press takes the task from an open dialog, and closing it in the middle begins no other", async () => {
  await show();
  await press("Put on the Board…");
  const other = await kim(), [theirs] = other.list();
  await act(async () => { await other.toBoard(theirs, theirs.tasks[1], boardOf(mini, scopeOf("Kim"))); }); await settled();
  expect(must(dialog()).textContent).not.toContain("Book the room");
  let go = () => {}; h.hold = new Promise((r) => { go = r; });
  await press("Put 2 on the Board");
  expect(lines()[0]).toContain("You are putting this on the Board");
  await press("Close");
  await act(async () => { go(); }); await settled();
  expect(h.tasks.map((t) => t.title)).toEqual(["Book the room", "Write the runbook"]);
  expect(lines()[0]).toContain("You put this on the Board"); expect(lines()[1]).toContain("Kim put this on the Board");
});

it("says why also when the dialog was closed before the answer", async () => {
  await show(); await press("Put on the Board…");
  let go = () => {}; h.hold = new Promise((r) => { go = r; }); h.fail = "request_denied";
  await press("Put 3 on the Board"); await press("Close");
  await act(async () => { go(); }); await settled();
  expect(h.toasts).toEqual(["That was not allowed, so it is not on the Board."]);
  expect(lines()[0]).toContain("Take this");
});

it("begins nothing more once Voice is in another workspace, and the next person goes on from there without a second task", async () => {
  await show(); const c = h.collab as ReturnType<typeof net.collab>;
  await press("Put on the Board…");
  let go = () => {}; h.hold = new Promise((r) => { go = r; });
  await press("Put 3 on the Board");
  await act(() => c.setScope(PERSONAL)); await act(async () => { go(); }); await settled();
  expect(h.tasks.map((t) => t.title)).toEqual(["Write the runbook"]);
  expect(h.toasts).toEqual([expect.stringContaining("It is on the Board, but the handoff could not keep that.")]);
  const other = must(await openHandoffTeam(net.collab(scopeOf("Kim")), () => Date.now() + 1)), [theirs] = other.list();
  expect(theirs.tasks[0].taken?.onBoard).toEqual({ id: "", stuck: true });
  expect(await other.toBoard(theirs, theirs.tasks[0], boardOf(mini, scopeOf("Kim")))).toEqual({ is: "made", id: "tsk_1" });
  expect(h.tasks).toHaveLength(1);
});

it("offers it only where it can go: not without Board, offline, or to someone who only reads", async () => {
  const other = await kim(), [theirs] = other.list();
  await other.toBoard(theirs, theirs.tasks[0], boardOf(mini, scopeOf("Kim")));
  h.here = false; await show();
  expect(button("Put on the Board…")).toBeUndefined(); expect(button("on the Board")).toBeUndefined();
  expect(lines()[0]).toContain("Kim put this on the Board. To open it, add Board from the Library.");
  h.here = true; await act(() => h.look()); await settled();
  expect(button("Put on the Board…")).toBeDefined();
  await act(() => net.connect(false)); await settled();
  expect(button("Put on the Board…")).toBeUndefined();
  await act(() => net.connect(true)); await act(() => render(null, root));
  await show(scopeOf("Lee", "viewer"));
  expect(button("Put on the Board…")).toBeUndefined();
  expect(button("Open “Write the runbook” on the Board")).toBeDefined();
});
