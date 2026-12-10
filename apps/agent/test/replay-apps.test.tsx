// @vitest-environment happy-dom
// Replay (labs, app setting `labsReplay`): the world at a step as one box per app the chat changed, and a mark on each
// step saying whether what it did can be taken back. Both only show, from the kept checkpoint copies.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appName, stepUndo, worldAt, worldSteps } from "../src/core/replay-world";
import type { Conversation, ConvItem, FileSnapshot, Run, Step } from "../src/core/types";
import { appLines, ReplayApps } from "../src/ui/ReplayApps";
import { ReplayWorld } from "../src/ui/ReplayWorld";

const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };

const user = (id: string, text: string): ConvItem => ({ kind: "user", id, text, at: 1 });
const runItem = (id: string, runId: string): ConvItem => ({ kind: "run", id, runId, at: 1 });
const tool = (id: string, action: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", action, title: `Step ${id}`, status: "ok", startedAt: 1, endedAt: 2, ...o });
const run = (id: string, steps: Step[] = []): Run => ({
  id, conversationId: "conv_1", title: id, prompt: id, status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps, segments: [], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
});
const snap = (path: string, before: string | undefined, after: string | undefined, at: number, o: Partial<FileSnapshot> = {}): FileSnapshot => ({
  action: "editor.write.v1", app: "dev.mini.editor", path, existed: before !== undefined,
  ...(before !== undefined ? { beforeContent: before } : {}), ...(after !== undefined ? { afterContent: after } : {}), at, ...o,
});
const write = (id: string, path: string, o: Partial<Step> = {}) => tool(id, "editor.write.v1", { title: `Edit ${path}`, risk: "write_local", input: { path }, ...o });
const store = () => ({ get: async () => undefined, set: async () => { throw new Error("the world view wrote to the store"); } });

// Turn 1 reads a page and makes b.ts; turn 2 rewrites a.ts and sends a mail; turn 3 rewrites a.ts, adds a calendar event
// with no kept copy, and tries a mail that was refused.
const runs: Record<string, Run> = {
  r1: run("r1", [tool("m", "model.x", { kind: "model", title: "Thinking" }), tool("p", "browser.read.v1", { title: "Read the invoice page", risk: "read" }), write("w1", "src/b.ts")]),
  r2: run("r2", [write("w1", "src/a.ts"), tool("s1", "mail.send.v1", { title: "Send mail to Dana", risk: "send_publish" })]),
  r3: run("r3", [
    write("w1", "src/a.ts"),
    tool("c1", "calendar.add.v1", { title: "Add Pay Northwind on Friday", risk: "write_local" }),
    tool("s2", "mail.send.v1", { title: "Send mail to Lee", risk: "send_publish", status: "denied" }),
  ]),
};
const conv = (): Conversation => ({
  id: "conv_1", title: "Doc", createdAt: 1, updatedAt: 5, history: [], lastStatus: "done",
  items: [user("m1", "Start the doc"), runItem("i1", "r1"), user("m2", "Rewrite it"), runItem("i2", "r2"), user("m3", "Tidy up"), runItem("i3", "r3")],
  checkpoints: [
    { id: "cp_1", runId: "r1", label: "1", itemCount: 1, historyLength: 0, createdAt: 1, files: [snap("src/b.ts", undefined, "b1", 5)] },
    { id: "cp_2", runId: "r2", label: "2", itemCount: 3, historyLength: 0, createdAt: 2, files: [snap("src/a.ts", "v1", "v2", 10)] },
    { id: "cp_3", runId: "r3", label: "3", itemCount: 5, historyLength: 0, createdAt: 3, files: [snap("src/a.ts", "v2", "v3", 20)] },
  ],
});

describe("Replay: what each step left behind", () => {
  it("marks each step by whether what it did can be taken back, and names its app", () => {
    expect(worldSteps(conv(), runs).map((s) => [s.id, s.app, s.undo])).toEqual([
      ["r1:p", "browser", "read"],
      ["r1:w1", "editor", "back"],
      ["r2:w1", "editor", "back"],
      ["r2:s1", "mail", "outside"],
      ["r3:w1", "editor", "back"],
      ["r3:c1", "calendar", "uncopied"],
      ["r3:s2", "mail", "none"],
    ]);
  });

  it("gives no mark to a step that did nothing that counts", () => {
    const ok = { status: "ok", kind: "tool" } as const;
    expect(stepUndo({ ...ok, risk: "write_local", simulated: true }, 1, false)).toBe("none");
    expect(stepUndo({ ...ok, risk: "send_publish", status: "error" }, 0, false)).toBe("none");
    expect(stepUndo({ ...ok, virtual: "delegate" }, 0, false)).toBe("none");
    expect(stepUndo({ ...ok }, 0, false)).toBe("none");
    expect(stepUndo({ ...ok, risk: "destructive" }, 0, false)).toBe("uncopied");
    expect(stepUndo({ ...ok, risk: "destructive" }, 2, false)).toBe("back");
    expect(stepUndo({ ...ok, risk: "write_external" }, 0, true)).toBe("outside");
    expect(stepUndo({ status: "ok", kind: "agent", risk: "write_local" }, 0, true)).toBe("outside");
  });

  it("names apps plainly", () => {
    expect(appName("mail")).toBe("Mail");
    expect(appName("dev.mini.notes")).toBe("Notes");
    expect(appName("local_agent")).toBe("A local agent");
    expect(appName("my_ledger-app")).toBe("My ledger app");
    expect(appName("")).toBe("Another app");
  });
});

describe("Replay: the world as one box per app", () => {
  it("boxes only the apps the chat changed, marked when something there changed after the cut", async () => {
    const w = await worldAt(store(), conv(), runs, { turn: 1 });
    expect(w.apps.map((a) => [a.key, a.name, a.differs])).toEqual([["editor", "Editor", true], ["mail", "Mail", true], ["calendar", "Calendar", true]]);
    expect(w.readOnly).toEqual(["Browser"]);
    const [editor, mail, calendar] = [must(w.apps[0], "editor"), must(w.apps[1], "mail"), must(w.apps[2], "calendar")];
    expect(editor.files.map((f) => f.label).sort()).toEqual(["src/a.ts", "src/b.ts"]);
    expect(appLines(editor)).toEqual([
      { text: "src/a.ts: changed later", later: true },
      { text: "src/b.ts: as it is now", later: false },
    ]);
    expect(appLines(mail)).toEqual([{ text: "After this point: Send mail to Dana. It left Mini, so no rewind takes it back.", later: true }]);
    expect(appLines(calendar)).toEqual([{ text: "After this point: Add Pay Northwind on Friday, with no copy kept. It stays as it is.", later: true }]);
  });

  it("follows a picked step, and at the end of the chat no box is marked", async () => {
    const mid = await worldAt(store(), conv(), runs, { turn: 2, step: "r2:s1" });
    const mail = must(mid.apps.find((a) => a.key === "mail"), "mail");
    expect(appLines(mail)).toEqual([{ text: "Send mail to Dana: done, and it can't be taken back", later: false }]);
    expect(mail.differs).toBe(false);
    expect(must(mid.apps.find((a) => a.key === "editor"), "editor").differs).toBe(true);

    const end = await worldAt(store(), conv(), runs, { turn: 3 });
    expect(end.apps.every((a) => !a.differs)).toBe(true);
    expect(appLines(must(end.apps.find((a) => a.key === "calendar"), "calendar"))).toEqual([{ text: "Add Pay Northwind on Friday: no copy kept", later: false }]);
  });

  it("a chat that only changed notes shows one box", async () => {
    const c: Conversation = {
      ...conv(), items: [user("m1", "Tag it"), runItem("i1", "rn")],
      checkpoints: [{ id: "cp", runId: "rn", label: "1", itemCount: 1, historyLength: 0, createdAt: 1, files: [{ action: "notes.update.v1", app: "dev.mini.notes", id: "n1", existed: true, beforeContent: "a", afterContent: "a #paid", at: 3 }] }],
    };
    const r = { rn: run("rn", [tool("u", "notes.update.v1", { title: "Tag the note", risk: "write_local", input: { id: "n1" } })]) };
    const w = await worldAt(store(), c, r, { turn: 1 });
    expect(w.apps.map((a) => a.name)).toEqual(["Notes"]);
    expect(w.readOnly).toEqual([]);
  });
});

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };

describe("Replay: the boxes and marks in the world view", () => {
  it("draws a box per changed app with its lines, names read-only apps, and has nothing to press", async () => {
    const w = await worldAt(store(), conv(), runs, { turn: 1 });
    await act(() => render(<ReplayApps at={w} />, root));
    const boxes = [...root.querySelectorAll<HTMLElement>(".ag-replay-app")];
    expect(boxes.map((b) => b.querySelector("b")?.textContent)).toEqual(["Editor", "Mail", "Calendar"]);
    expect(boxes.every((b) => b.hasAttribute("data-differs"))).toBe(true);
    expect(boxes[0]?.getAttribute("aria-labelledby")).toBe("ag-replay-app-0");
    expect(boxes[0]?.textContent).toContain("Changes after this point");
    expect(boxes[1]?.textContent).toContain("After this point: Send mail to Dana. It left Mini, so no rewind takes it back.");
    expect(root.textContent).toContain("Only read: Browser.");
    expect(root.querySelector("#ag-replay-apps-h")?.textContent).toBe("Apps this chat changed");
    expect(root.querySelectorAll("button, input, a")).toHaveLength(0);

    const end = await worldAt(store(), conv(), runs, { turn: 3 });
    await act(() => render(<ReplayApps at={end} />, root));
    expect([...root.querySelectorAll(".ag-replay-app")].some((b) => b.hasAttribute("data-differs"))).toBe(false);
    expect(root.textContent).not.toContain("Changes after this point");

    await act(() => render(<ReplayApps at={{ apps: [], readOnly: [] }} />, root));
    expect(root.innerHTML).toBe("");
  });

  it("puts the boxes in the world view and a mark beside each step, leaving the step's own button as it was", async () => {
    const c = conv();
    const calls: unknown[] = [];
    const src = { replayWorld: (cv: Conversation, cut: { turn: number; step?: string }) => { calls.push(cut); return worldAt(store(), cv, runs, cut); } };
    await act(() => render(<ReplayWorld c={src} conv={c} runs={runs} turn={3} />, root));
    for (let i = 0; i < 50 && !root.querySelector(".ag-replay-app"); i++) await settle();
    expect([...root.querySelectorAll(".ag-replay-app b")].map((b) => b.textContent)).toEqual(["Editor", "Mail", "Calendar"]);
    const rows = [...root.querySelectorAll<HTMLElement>(".ag-replay-world-step")].map((b) => [b.textContent, must(b.closest("li"), "step row").querySelector(".ag-replay-world-mark")?.textContent ?? ""]);
    expect(rows).toEqual([
      ["1Read the invoice page", "Read only"],
      ["1Edit src/b.ts · changed src/b.ts", "Can be taken back"],
      ["2Edit src/a.ts · changed src/a.ts", "Can be taken back"],
      ["2Send mail to Dana · done outside Mini", "Can't be taken back"],
      ["3Edit src/a.ts · changed src/a.ts", "Can be taken back"],
      ["3Add Pay Northwind on Friday", "No copy kept"],
      ["3Send mail to Lee · not allowed", ""],
    ]);
    // Only the world was read; the marks and boxes ask for nothing more.
    expect(calls).toEqual([{ turn: 3 }]);
  });
});
