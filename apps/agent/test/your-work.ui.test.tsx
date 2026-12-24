// @vitest-environment happy-dom
// "From your work" in the Add menu and "@" for workspace files, through the real Controller and Composer with a fake Mini: each row
// shows only while it is there, one press adds one chip read at that moment, and nothing is sent.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Controller } from "../src/ui/controller";
import { Composer } from "../src/ui/parts";

const ACTIONS = [
  { id: "files.read.v1", appId: "dev.mini.files", sideEffect: "none" }, { id: "files.search.v1", appId: "dev.mini.files", sideEffect: "none" },
  { id: "editor.read.v1", appId: "dev.mini.editor", sideEffect: "none" }, { id: "editor.files.recent.v1", appId: "dev.mini.editor", sideEffect: "none" },
];
const RUN = { id: "r-1", command: "npm run typecheck", folder: "/w", endedAt: 5, took: 1, exit: 2, errors: 2, warnings: 0, left: null, tries: 1, running: false, files: [{ path: "/w/src/cart.ts", problems: [{ line: 11, words: "no" }] }] };
const root = document.createElement("div");
document.body.append(root);
const controllers: Controller[] = [];
afterEach(async () => { render(null, root); vi.restoreAllMocks(); for (const c of controllers.splice(0)) await c.dispose(); });

function start(o: { links?: boolean; git?: boolean; actions?: unknown[] } = {}) {
  const kv = new Map<string, unknown>(), links = new Map<string, { say(event: string, v: unknown): void; closed: boolean }>(), calls: unknown[] = [];
  const disk: Record<string, string> = { "src/cart.ts": "one\ntwo\nthree\n" };
  const changed = [{ path: "src/price.ts", index: ".", worktree: "M" }, { path: ".env", index: "?", worktree: "?", untracked: true }];
  const invoke = vi.fn(async (id: string, input: { path?: string; query?: string }) => {
    if (id === "editor.files.recent.v1") return { status: "ok", output: { files: [{ path: "src/cart.ts", active: true }, { path: "lib/cards.ts" }] } };
    if (id === "files.search.v1") return { status: "ok", output: { results: [{ match: "name", path: "test/cart.test.ts" }, { match: "name", path: "src/cart.ts" }] } };
    const content = disk[input.path ?? ""];
    if (content === undefined) throw new Error("ENOENT");
    return { status: "ok", output: { path: input.path, content } };
  });
  const mini = {
    context: { workspace: "w" }, settings: {}, on: () => () => {},
    kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
    model: { models: async () => [] }, cap: async () => ({}), capStream: async function* () {}, actions: { list: async () => [] },
    ui: { setTitle() {}, island() {}, openView: vi.fn() }, invoke,
    ...(o.git === false ? {} : { git: { status: async () => ({ head: "abc", files: changed }), diff: async () => ({ patch: "diff --git a/src/price.ts b/src/price.ts\n--- a/src/price.ts\n+++ b/src/price.ts\n@@ -1 +1 @@\n-a\n+b\n", truncated: false }) } }),
    ...(o.links === false ? {} : { link: { consume: (id: string) => {
      const subs = new Map<string, (v: unknown) => void>(), l = { closed: false, say: (e: string, v: unknown) => subs.get(e)?.(v) };
      links.set(id, l);
      return { on: (e: string, fn: (v: unknown) => void) => { subs.set(e, fn); return () => {}; }, close: () => { l.closed = true; },
        call: async (name: string, args: unknown) => { calls.push([id, name, args, l.closed]); return { ok: true, title: "npm run typecheck", text: "Command: npm run typecheck\nexit 2", ran: { command: "npm run typecheck", cwd: "/w" } }; } };
    } } }),
  };
  const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "main" } } as never);
  c.set({ actions: (o.actions ?? ACTIONS) as never });
  controllers.push(c);
  return { c, invoke, links, calls, disk };
}
const draw = (c: Controller) => act(async () => { render(<Composer c={c} s={c.state} />, root); });
const wait = (ms = 30) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const rows = () => [...root.querySelectorAll('[role="group"][aria-label="From your work"] [role="menuitem"]')].map((b) => [...b.querySelectorAll("span")].map((s) => s.textContent).join(" | "));
const press = async (words: string) => { await act(async () => { must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim().startsWith(words))).click(); }); await wait(); };
const say = async (l: { say(e: string, v: unknown): void } | undefined, v: unknown) => { await act(async () => { must(l).say("state", v); }); };
const type = async (c: Controller, v: string, ms = 350) => {
  const ta = must(root.querySelector<HTMLTextAreaElement>("textarea"));
  await act(async () => { ta.value = v; ta.setSelectionRange(v.length, v.length); ta.dispatchEvent(new Event("input", { bubbles: true })); });
  await wait(ms); await draw(c);
  return ta;
};
const offers = () => [...root.querySelectorAll('[role="option"]')].map((b) => [b.querySelector(".t")?.textContent, b.querySelector(".s")?.textContent]);

describe("From your work", () => {
  it("is not there when nothing is: no links, no git", async () => {
    const { c } = start({ links: false, git: false });
    await draw(c); await press("Add");
    expect(root.querySelector('[role="menu"]')).not.toBeNull();
    expect(root.textContent).not.toContain("From your work");
  });

  it("asks only while the menu is open, and shows each thing as it comes and goes", async () => {
    const { c, links } = start();
    await draw(c);
    expect(links.size).toBe(0);
    await press("Add");
    await act(async () => { await vi.waitFor(() => expect([...links.keys()]).toEqual(["coding.lastrun", "editor.front"]), { timeout: 5000 }); }); // its code loads with the first menu
    await wait();
    expect(rows()).toEqual(["Changes since last commit | 2 files"]);
    await say(links.get("coding.lastrun"), { v: 1, run: RUN });
    await say(links.get("editor.front"), { v: 1, file: { path: "src/cart.ts", name: "cart.ts", line: 2 } });
    expect(rows()).toEqual(["Last errors in Terminal | npm run typecheck, failed, 2 errors", "Changes since last commit | 2 files", "File in the Editor | src/cart.ts, line 2"]);
    await say(links.get("coding.lastrun"), { v: 1, run: { ...RUN, command: "npm run dev", watching: true, server: true } });
    expect(rows()[0]).toBe("Last errors in Terminal | npm run dev, still running, 2 errors"); // a server has not failed: it goes on
    await say(links.get("coding.lastrun"), { v: 1, run: { ...RUN, exit: 0, errors: 0, files: [] } });
    await say(links.get("editor.front"), { v: 1, file: { path: "certs/.env", name: ".env", line: 1 } });
    expect(rows()).toEqual(["Changes since last commit | 2 files"]);
    await press("Add");
    expect([...links.values()].every((l) => l.closed)).toBe(true);
    expect(c.state.attachments).toEqual([]);
  });

  it("does not name the Editor's file a second time when it is open beside the chat, unless it says more of it", async () => {
    const { c, links } = start({ git: false });
    c.besideViews = async () => [{ kind: "item", itemId: "i1", title: "cart.ts", item: { kind: "file", path: "src/cart.ts", title: "cart.ts" } }];
    await draw(c); await press("Add");
    await act(async () => { await vi.waitFor(() => expect(links.size).toBe(2), { timeout: 5000 }); });
    expect(root.textContent).toContain("File: cart.ts");
    const front = { path: "src/cart.ts", name: "cart.ts", line: 2 };
    await say(links.get("editor.front"), { v: 1, file: front });
    expect(rows()).toEqual([]);
    await say(links.get("editor.front"), { v: 1, file: { ...front, selection: { from: 2, to: 3 } } });
    expect(rows()).toHaveLength(1);
    await say(links.get("editor.front"), { v: 1, file: { ...front, path: "src/price.ts", name: "price.ts" } });
    expect(rows()).toHaveLength(1);
  });

  it("adds one chip for a press, as Terminal hands the run over, and the link stays until it is read", async () => {
    const { c, links, calls } = start();
    await draw(c); await press("Add");
    await say(links.get("coding.lastrun"), { v: 1, run: RUN });
    await press("Last errors in Terminal");
    expect(root.querySelector('[role="menu"]')).toBeNull();
    expect(calls).toEqual([["coding.lastrun", "read", { id: "r-1" }, false]]);
    expect(links.get("coding.lastrun")?.closed).toBe(true);
    expect(c.state.attachments).toEqual([expect.objectContaining({ kind: "terminal", label: "npm run typecheck", refId: "work:run", ran: { command: "npm run typecheck", cwd: "/w" } })]);
    expect(c.state.conv).toBeFalsy(); // nothing was sent
    // The same run handed over by Terminal before is not on the message twice.
    c.set({ attachments: [{ kind: "terminal", label: "npm run typecheck", text: "earlier" }] });
    await draw(c); await press("Add");
    await say(links.get("coding.lastrun"), { v: 1, run: RUN });
    await press("Last errors in Terminal");
    expect(c.state.attachments.map((a) => a.refId)).toEqual(["work:run"]);
  });

  it("reads the file in front at the press, and a second press takes the place of the first", async () => {
    const { c, links, disk } = start();
    for (const second of [false, true]) {
      await draw(c); await press("Add");
      await say(links.get("editor.front"), { v: 1, file: { path: "src/cart.ts", name: "cart.ts", line: 2, ...(second ? { selection: { from: 2, to: 3 } } : {}) } });
      disk["src/cart.ts"] = second ? "one\nTWO\nthree\n" : "one\ntwo\nthree\n";
      await press("File in the Editor");
    }
    expect(c.state.attachments.map((a) => a.label)).toEqual(["cart.ts, lines 2 to 3"]);
    expect(c.state.attachments[0]?.text).toContain("2: TWO\n3: three");
  });

  it("adds the changes, with a file that may hold keys only named; and says it when the file is gone", async () => {
    const { c, links, disk } = start();
    await draw(c); await press("Add"); await press("Changes since last commit");
    await act(async () => { await vi.waitFor(() => expect(c.state.attachments).toHaveLength(1), { timeout: 5000 }); });
    expect(c.state.attachments[0]).toMatchObject({ label: "Changes since last commit, 2 files" });
    expect(c.state.attachments[0]?.text).toContain("- .env (new; it may hold passwords or keys");
    await draw(c); await press("Add");
    await say(links.get("editor.front"), { v: 1, file: { path: "src/cart.ts", name: "cart.ts", line: 2 } });
    delete disk["src/cart.ts"];
    await press("File in the Editor");
    expect(c.state.attachments).toHaveLength(1);
    expect(c.state.error).toBe("Could not read cart.ts: it is not there any more, or it is not a text file.");
  });
});

describe("@ finds files by name", () => {
  it("offers the one in front first, then changed and found ones, with their folder; Enter attaches it", async () => {
    const { c, invoke } = start();
    await draw(c);
    await type(c, "fix @ca");
    expect(offers()).toEqual([["@cart.ts", "File · src · in front in the Editor"], ["@cards.ts", "File · lib · open in the Editor"], ["@cart.test.ts", "File · test"]]);
    expect(invoke.mock.calls.filter(([id]) => id === "files.read.v1")).toEqual([]); // names only until a pick
    const ta = must(root.querySelector("textarea"));
    await act(async () => { ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await wait();
    expect(c.state.attachments).toEqual([expect.objectContaining({ kind: "file", label: "cart.ts", text: "one\ntwo\nthree\n", from: { kind: "file", path: "src/cart.ts" } })]);
    expect(must(root.querySelector("textarea")).value).toBe("fix ");
  });

  it("keeps the line of @cart.ts:2, finds the file for it, and one search serves the same name", async () => {
    const { c, invoke } = start();
    await draw(c);
    await type(c, "@cart.ts"); await type(c, "@cart.ts:2");
    expect(offers()).toEqual([["@cart.ts:2", "File · src · in front in the Editor"]]);
    expect(invoke.mock.calls.filter(([id]) => id === "files.search.v1")).toHaveLength(1);
    const ta = must(root.querySelector("textarea"));
    await act(async () => { ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })); });
    await wait();
    expect(c.state.attachments).toEqual([expect.objectContaining({ label: "cart.ts, line 2", from: { kind: "file", path: "src/cart.ts", line: 2 } })]);
    expect(c.state.attachments[0]?.text).toContain("The person points at line 2:\n2: two\n");
  });

  it("starts @file: with the files that are open or changed, with no search; one with keys in it is not named", async () => {
    const { c, invoke } = start();
    await draw(c); await type(c, "@file:");
    expect(offers()).toEqual([["@cart.ts", "File · src · in front in the Editor"], ["@cards.ts", "File · lib · open in the Editor"], ["@price.ts", "File · src · changed"]]);
    expect(invoke.mock.calls.filter(([id]) => id === "files.search.v1")).toEqual([]);
    const none = start({ git: false, actions: ACTIONS.slice(0, 3) });
    render(null, root); await draw(none.c); await type(none.c, "@file:");
    expect(root.querySelector('.ag-mention-menu[role="status"]')?.textContent).toBe("Type two letters of a file's name.");
  });

  it("asks nothing for one letter, for another kind of mention, or without an app that reads files", async () => {
    const { c, invoke } = start();
    await draw(c);
    await type(c, "@c"); await type(c, "@tab:cart");
    expect(invoke.mock.calls.filter(([id]) => /^(files|editor)\./.test(id))).toEqual([]);
    const none = start({ actions: [ACTIONS[3]] });
    await draw(none.c); await type(none.c, "@cart");
    expect(offers()).toEqual([]);
  });
});
