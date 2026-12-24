// Which chat waits for a command, and what it is told: only after that session's next run of exactly that command, in its folder.
import { expect, it, vi } from "vitest";
import type { CmdEntry } from "../src/cmdLog";
import { readTerminalAsk } from "../src/openTerminal";
import { SameChat } from "../src/sameChat";
import { stillIntent, stillWords } from "../src/stillFails";

const AGENT = "dev.mini.agent", REPLY = { from: AGENT, chat: "conv_1" };
const two = ["src/cart.ts(11,5): error TS2322: Type 'string' is not a number.", "src/cart.ts(17,3): error TS2339: No price."];
function world() {
  let n = 0;
  const sessions = new Map<string, { last: { entry: CmdEntry | null; lines: () => { lines: string[]; cut: boolean } } }>();
  const changed = vi.fn();
  const same = new SameChat({ session: (id) => sessions.get(id), changed });
  const run = (session: string, command: string, o: { exit?: number | null; lines?: string[]; at?: number; cwd?: string } = {}): CmdEntry => {
    const at = o.at ?? 100;
    const e: CmdEntry = { n: ++n, command, untold: null, cwd: o.cwd ?? "/w", startedAt: at, endedAt: null, running: true, exit: null, prompt: null, start: null, end: null, gap: 1, endCol: 0 };
    sessions.set(session, { last: { entry: e, lines: () => ({ lines: o.lines ?? [], cut: false }) } });
    same.started(session);
    Object.assign(e, { running: false, exit: o.exit === undefined ? 2 : o.exit, endedAt: at + 5 });
    same.ended(session);
    return e;
  };
  return { same, run, changed, sessions };
}
const keys = (count: number, ...of: string[]) => ({ count, keys: new Set(of) });

it("goes back to that chat after the next run of exactly that command, not after another one", () => {
  const w = world();
  w.same.asked("s", w.run("s", "npm test", { at: 10 }), keys(2));
  w.same.wait("s", "npm test", "/w/", REPLY, "s", 50);
  expect(w.same.tell("s")).toBeNull(); // that failure is the one it was asked about
  w.run("s", "git diff", { exit: 1, at: 60 });
  expect(w.same.tell("s")).toBeNull();
  w.run("s", "npm test ", { at: 65 });
  w.run("s", "npm test", { at: 70, cwd: "/w/web" });
  expect(w.same.tell("s")).toBeNull();
  w.run("s", "npm test", { at: 80 });
  expect(w.same.tell("s")).toMatchObject({ kind: "fails", tries: 2, most: 2, from: AGENT, chat: "conv_1" });
  w.run("other", "npm test", { at: 90 });
  expect(w.same.tell("other")).toBeNull();
});

it("says it passed once, with how many tries it took; run again later it is a new matter", () => {
  const w = world();
  w.same.wait("s", "npm test", undefined, REPLY, "s", 50);
  w.run("s", "npm test", { at: 60 });
  w.run("s", "npm test", { at: 70, exit: 130 }); // stopped: not a try, and nothing to tell
  expect(w.same.tell("s")).toBeNull();
  w.run("s", "npm test", { at: 80, exit: 0 });
  expect(w.same.tell("s")).toMatchObject({ kind: "passed", tries: 3 });
  const told = w.changed.mock.calls.length, before = w.same.ended;
  w.same.ended = () => {}; // the line at the foot of the pane asks first
  w.run("s", "npm test", { at: 90 });
  w.same.ended = before;
  expect(w.same.tell("s")).toBeNull();
  expect(w.same.checks(AGENT)).toEqual([]);
  expect(w.changed.mock.calls.length).toBe(told + 1); // so the chat no longer says it passed
});

it("says while it runs", async () => {
  const w = world();
  w.same.wait("s", "npm test", "/w", REPLY, "s", 50);
  const e = w.run("s", "npm test", { at: 60, exit: 0 });
  w.sessions.set("s", { last: { entry: { ...e, n: 9, startedAt: 70, running: true, exit: null, endedAt: null }, lines: () => ({ lines: [], cut: false }) } });
  w.same.wait("s", "npm test", "/w", REPLY, "s", 65); // the next fix
  w.same.started("s");
  await vi.waitFor(() => expect(w.same.checks(AGENT)[0]).toMatchObject({ running: true, last: null }));
});

it("tells an app only of its own chats, and keeps the newest fix", () => {
  const w = world();
  w.same.wait("s", "npm test", "/w", REPLY, "s", 50);
  w.same.wait("t", "make", "/w", { from: "com.other", chat: "conv_1" }, "t", 50);
  w.same.wait("s", "npm test", "/w", { from: AGENT, chat: "conv_old" }, "s", 20); // an older chat was opened
  expect(w.same.checks(AGENT)).toEqual([{ chat: "conv_1", command: "npm test", folder: "/w", running: false, last: null }]);
  w.run("s", "npm test", { at: 60 });
  w.same.wait("s", "npm test", "/w", REPLY, "s", 50); // the chat was opened again
  expect(w.same.checks(AGENT)[0]?.last).toMatchObject({ startedAt: 60, exit: 2 });
  expect(w.same.tell("s")?.tries).toBe(2);
  expect(w.same.placeOf(AGENT, "conv_1")).toBe("s");
  expect(w.same.placeOf("com.other", "conv_1")).toBeNull();
  w.run("s", "ls", { exit: 0, at: 70 });
  expect(w.same.placeOf(AGENT, "conv_1")).toBeNull(); // its output is no longer the last
  w.same.asked("s", w.run("s", "npm test", { at: 80 }), null); // asked in a new chat
  expect(w.same.checks(AGENT)).toEqual([]);
});

it("counts how many are left, marks what is new, and says nothing it does not know", async () => {
  const w = world();
  const { errorKeys } = await import("../src/askLast");
  const first = w.run("s", "tsc", { lines: two, at: 10 });
  w.same.asked("s", first, errorKeys(first, two));
  w.same.wait("s", "tsc", "/w", REPLY, "s", 50);
  const out = ["src/cart.ts(19,3): error TS2339: No price."], e = w.run("s", "tsc", { lines: out, at: 60 });
  const tell = w.same.tell("s");
  if (!tell) throw new Error("nothing to tell");
  const { data, errors } = stillIntent({ entry: e, output: { lines: out, cut: false }, title: "t", session: "s" }, tell);
  expect(data).toMatchObject({ prompt: "It still fails: 1 of 2 errors left.", chat: "conv_1", attachments: [{ kind: "terminal", title: "tsc", ran: { command: "tsc", cwd: "/w", session: "s" } }] });
  expect(data.attachments[0]?.text).not.toContain("(new)"); // the same one, two lines further down
  w.same.tellSent("s", e, errors);
  const worse = ["src/cart.ts(19,3): error TS2339: No price.", "src/a.ts(1,1): error TS1005: ; expected."], e2 = w.run("s", "tsc", { lines: worse, at: 70 });
  const again = w.same.tell("s");
  if (!again) throw new Error("nothing to tell");
  const next = stillIntent({ entry: e2, output: { lines: worse, cut: false }, title: "t", session: "s" }, again).data;
  expect(next.prompt).toBe("It still fails: 2 errors.");
  expect(next.attachments[0]?.text).toMatch(/a\.ts:1:1 .*\(new\)/);
  expect(next.attachments[0]?.text.match(/\(new\)/g)).toHaveLength(1);
  await vi.waitFor(() => expect(w.same.checks(AGENT)[0]?.last?.errors).toBe(2));
  expect(stillWords(null, 2)).toBe("It still fails.");
});

it("a pass carries the command and how it ended, not its output", () => {
  const w = world();
  w.same.wait("s", "tsc", "/w", REPLY, "s", 50);
  const e = w.run("s", "tsc", { exit: 0, at: 60, lines: ["secret things"] }), tell = w.same.tell("s");
  if (!tell) throw new Error("nothing to tell");
  expect(stillIntent({ entry: e, output: { lines: ["secret things"], cut: false }, title: "t", session: "s" }, tell).data).toEqual({
    prompt: "It passes now.", chat: "conv_1", attachments: [{ kind: "terminal", title: "tsc", text: "Command: tsc\nFolder: /w\nExit code: 0\nTook: under 1s" }],
  });
});

it("takes a chat only with a command, a sender and an id that is one", () => {
  const read = (data: unknown, from?: string) => readTerminalAsk(data, from).reply;
  expect(read({ command: "ls", reply: { chat: "conv_1", extra: 1 } }, AGENT)).toEqual(REPLY);
  expect(read({ command: "ls", reply: { chat: "conv_1" } })).toBeUndefined();
  expect(read({ reply: { chat: "conv_1" } }, AGENT)).toBeUndefined();
  for (const chat of ["a b", "", "x".repeat(201), 4, null, "a\nb"]) expect(read({ command: "ls", reply: { chat } }, AGENT)).toBeUndefined();
  expect(read({ command: "ls", reply: "conv_1" }, AGENT)).toBeUndefined();
});
