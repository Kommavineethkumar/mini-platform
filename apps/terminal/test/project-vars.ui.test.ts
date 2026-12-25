// @vitest-environment happy-dom
// A project's variables in a new terminal (Labs): the line that sets them comes before every key, or not at all. The real pane and the
// real PtyLink; only the WebSocket and Mini's shell are fakes.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DeskProject } from "@mini/kit/src/projectDesk";
import type { LiveHooks } from "../src/live";
import type { LinkSocket } from "../src/ptylink";

const toast = vi.hoisted(() => vi.fn());
vi.mock("@mini/sdk", () => ({ mini: { ui: { toast } } }));
const { hearDesk, DESK_VARS_DONE } = await import("@mini/kit/src/projectDesk");
const { FirstLine, isAnswer, MAX_KEPT } = await import("../src/desk/firstLine");
const { ANSWER_MS, KEYS_MS, PROMPT_MS, ProjectVars } = await import("../src/desk/vars");
const { LiveSession } = await import("../src/live");
const { PtyLink } = await import("../src/ptylink");
const { DEFAULTS } = await import("../src/settings");
const { atPrompt } = await import("../src/setupsLab");

class FakeWs implements LinkSocket {
  binaryType = "blob"; readyState = 0;
  onopen: LinkSocket["onopen"] = null; onclose: LinkSocket["onclose"] = null; onerror: LinkSocket["onerror"] = null; onmessage: LinkSocket["onmessage"] = null;
  sent: unknown[] = [];
  send(d: unknown) { this.sent.push(d); }
  close() { this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.(); }
  prints(s: string) { this.onmessage?.({ data: new TextEncoder().encode(s).buffer }); }
  input(): string { return this.sent.filter((x): x is Uint8Array => x instanceof Uint8Array).map((x) => new TextDecoder().decode(x)).join(""); }
}
const SHOP: DeskProject = { id: "shop", name: "Shop", color: "", vars: true, ids: new Set() };
const PROMPT = "\x1b]133;A\x07$ \x1b]133;B\x07";
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const asked: unknown[] = [];

function setup(o: { project?: DeskProject | null; vars?: InstanceType<typeof ProjectVars> } = {}) {
  const project = { now: o.project === undefined ? SHOP : o.project }, order: string[] = [], inputs: string[] = [];
  const hooks: LiveHooks = { onSelection() {}, onContextMenu() {}, onAskAgent() {}, onCopied() {}, onExit() {}, onFind() {}, onFindStep() {}, onZoom() {}, onConfirmPaste: () => Promise.resolve(true), onLink() {}, onInput: (d) => { inputs.push(d); } };
  const s = new LiveSession(document.body.appendChild(document.createElement("div")), { dark: true, settings: { ...DEFAULTS, renderer: "dom" }, os: "mac", hooks });
  s.show();
  const ws = new FakeWs(), vars = o.vars ?? new ProjectVars({ live: () => s, project: () => project.now, say: () => { order.push("say"); } });
  const held = vars.hold(s, project.now);
  s.bind("7", new PtyLink("ws://host/7", () => ws));
  return { s, ws, vars, held, project, order, inputs, key: (d: string) => s.term.input(d, true) };
}
const answer = (set: boolean, session = "7") => { hearDesk({ name: DESK_VARS_DONE, args: { session, set } }); return wait(0); };

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("parent", { postMessage: (m: unknown) => { asked.push(m); } });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); document.body.replaceChildren(); toast.mockClear(); asked.length = 0; });

it("asks once the prompt is there, and what was typed meanwhile comes after the line, whole and in order", async () => {
  const t = setup();
  t.key("npm ");
  t.vars.give("7");
  t.ws.open();
  await wait(300);
  t.key("test");
  expect([asked, t.ws.input()]).toEqual([[], ""]);
  t.ws.prints(PROMPT);
  await wait(250);
  expect(t.order).toEqual(["say"]);
  expect(asked).toEqual([{ mini: 1, type: "project.vars", session: "7", project: "shop" }]);
  // Nothing else goes to that prompt either: another pane's keys wait too, and a command that would be put there finds it busy.
  t.s.type("\r");
  expect([atPrompt(t.s), t.s.seamPaste("ls"), t.ws.input(), t.inputs]).toEqual([false, false, "", []]);
  let over = false;
  void t.vars.settled("7").then(() => { over = true; });
  await answer(true, "8");
  expect([t.ws.input(), over]).toEqual(["", false]);
  await answer(true);
  expect([t.ws.input(), over]).toEqual(["npm test\r", true]);
  expect(t.inputs).toEqual(["npm ", "test"]); // the tab's other panes get what was typed here, not what came from them
  expect(atPrompt(t.s)).toBe(true);
  expect(toast).not.toHaveBeenCalled();
});

it("lets what the terminal answers its shell by itself through at once", async () => {
  const t = setup();
  t.vars.give("7");
  t.ws.open();
  await wait(0);
  t.key("\x1b[?1;2c"); t.key("a"); t.key("\x1b[3;1R");
  expect(t.ws.input()).toBe("\x1b[?1;2c\x1b[3;1R");
  const said = ["\x1b[?1;2c", "\x1b[>0;276;0c", "\x1b[12;40R", "\x1b[0n", "\x1b[?2026;2$y", "\x1b[?0u", "\x1b[I", "\x1b]11;rgb:0/0/0\x07", "\x1bP1+r\x1b\\"];
  const keys = ["\x1b", "\x1b[A", "\x1bOP", "\x1b[3~", "\x1b[1;5C", "\x1b]", "\x1bP", "\x1bb", "\x1b[200~x\x1b[201~", "c", "\r"];
  expect([said.filter((x) => !isAnswer(x)), keys.filter(isAnswer)]).toEqual([[], []]);
});

it("does not make the person wait: after a moment, or on Ctrl+C, the keys go, nothing is asked, and it is said once", async () => {
  const t = setup();
  t.vars.give("7");
  t.ws.open();
  t.ws.prints("Update now? [Y/n] ");
  await wait(1000);
  t.key("n");
  await wait(KEYS_MS + 200);
  expect(t.ws.input()).toBe("n");
  t.ws.prints(PROMPT);
  await wait(1000);
  expect(asked).toEqual([]);
  expect(toast.mock.calls).toEqual([["The variables of Shop are not set in the new terminal. “New terminal” in Mini's sidebar starts one with them."]]);
  const next = setup();
  next.vars.give("7");
  next.ws.open();
  await wait(100);
  next.key("\x03");
  await wait(200);
  expect(next.ws.input()).toBe("\x03");
});

it("leaves them out when the shell says no or never answers, and for a shell that shows no prompt it knows, whose keys wait only once", async () => {
  const no = setup();
  no.vars.give("7"); no.ws.open(); no.ws.prints(PROMPT);
  await wait(300);
  no.key("ls");
  await answer(false);
  expect([no.ws.input(), toast.mock.calls.length]).toEqual(["ls", 1]);
  const silent = setup();
  silent.vars.give("7"); silent.ws.open(); silent.ws.prints(PROMPT);
  await wait(300);
  silent.key("ls");
  await wait(ANSWER_MS);
  expect([silent.ws.input(), toast.mock.calls.length]).toEqual(["ls", 2]);
  const plain = setup();
  plain.vars.give("7"); plain.ws.open(); plain.ws.prints("$ ");
  await wait(PROMPT_MS + 200);
  expect([toast.mock.calls.length, plain.s.first]).toEqual([3, null]);
  expect(setup({ vars: plain.vars }).held).toBe(false);
});

it("is for a project with variables only, and gives up quietly when the tab is of none by then, or the pane is gone", async () => {
  expect([setup({ project: null }).held, setup({ project: { ...SHOP, vars: undefined } }).held]).toEqual([false, false]);
  const t = setup();
  t.project.now = null;
  t.vars.give("7"); t.ws.open(); t.ws.prints(PROMPT);
  t.key("ls");
  await wait(300);
  expect([t.ws.input(), asked, toast.mock.calls]).toEqual(["ls", [], []]);
  const closed = setup();
  closed.vars.give("7"); closed.s.hold(true);
  await wait(300);
  expect([closed.s.first, toast.mock.calls]).toEqual([null, []]);
});

it("keeps no part of a line: past its limit, or once the connection was lost, none of it goes", () => {
  const a = new FirstLine(), b = new FirstLine();
  a.keep("x".repeat(MAX_KEPT), true); a.keep("y", true);
  b.keep("rm ", true); b.drop(); b.keep("-r x", true);
  expect([a.take(), b.take()]).toEqual([[], []]);
});
