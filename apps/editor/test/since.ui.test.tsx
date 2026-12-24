// @vitest-environment happy-dom
// "See what changed" from the line after a failure in Terminal: only the files that changed since the command last passed, each beside
// how it was then, not beside the last commit; put back with Undo; and the question for the Agent. Over a real git folder.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/App";
import { gitHost } from "./gitHost";

const mocks = vi.hoisted(() => ({
  host: null as unknown as ReturnType<typeof import("./gitHost").gitHost>, heard: new Map<string, Set<(v: unknown) => void>>(), launched: null as unknown,
  sent: vi.fn(async (_: unknown) => ({ ok: true })), called: [] as [string, unknown][], trash: new Map<string, { path: string; text: string }>(),
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  get fs() { return mocks.host.fs; }, get git() { return mocks.host.git; },
  kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
  context: { workspace: "ws-git" }, handle: () => () => {}, view: {}, intents: { send: mocks.sent }, settings: {},
  call: async (id: string, input: { path: string; id: string }) => {
    mocks.called.push([id, input]);
    if (id === "files.trash.v1") { mocks.trash.set("t1", { path: input.path, text: mocks.host.text(input.path) }); mocks.host.remove(input.path); return { item: { id: "t1" } }; }
    const t = mocks.trash.get(input.id); if (t) mocks.host.put(t.path, t.text); return { path: t?.path };
  },
  ui: { setTitle: () => {}, toast: () => {}, toastError: () => {}, openView: vi.fn() },
  link: { provide: () => ({ publish: () => {}, close: () => {} }), consume: () => ({ status: { state: "down" }, on: () => () => {}, call: async () => null, close: () => {} }) },
  on: (name: string, fn: (v: unknown) => void) => {
    const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn));
    if (name === "intent" && mocks.launched) { const i = mocks.launched; mocks.launched = null; queueMicrotask(() => fn(i)); }
    return () => { set.delete(fn); };
  },
} }));
vi.setConfig({ testTimeout: 60_000 });
const soon = (fn: () => unknown) => vi.waitFor(fn, { timeout: 15_000 });
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

const h = () => mocks.host;
let root: HTMLDivElement;
const press = async (el: Element | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { (el as HTMLElement).click(); }); };
const named = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label || b.getAttribute("aria-label") === label);
const pane = () => root.querySelector<HTMLElement>(".rv");
const at = () => pane()?.querySelector("h2")?.getAttribute("title") ?? null;
const line = () => pane()?.querySelector(".rv-back .w")?.textContent ?? "";
const rows = (kind: string) => [...(pane()?.querySelectorAll(`.dr.${kind} .tx`) ?? [])].map((e) => e.textContent);
const next = async (to: string) => { await press(named("Next file")); await soon(() => expect(at()).toBe(to)); await soon(() => expect(pane()?.querySelector(".rv-body .diff, .rv-body .empty, .rv-body .center")).toBeTruthy()); };
const blob = (p: string) => h().run("rev-parse", `HEAD:${p}`).trim();
const PUT = "Put back to when it passed";

const open = async (over: Record<string, unknown> = {}) => {
  const since = {
    command: "npm test", passedAt: Date.now() - 20 * 60_000, top: "", commit: h().run("rev-parse", "HEAD").trim(),
    files: [{ path: "cart.ts", was: { text: "one, mine\ntwo\nthree\n" } }, { path: "gone.ts", gone: true, was: { blob: blob("gone.ts") } }, { path: "new.ts", was: { none: true } }, { path: "old.ts", was: { blob: blob("old.ts") } }, { path: "server.pem", was: { why: "secret" } }],
    failed: { title: "npm test", text: "Command: npm test\nExit code: 1", ran: { command: "npm test" } }, ...over,
  };
  mocks.launched = { intent: "show.changes", data: { paths: since.files.map((f) => `\${workspace}/${f.path}`), since } };
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); });
  await soon(() => { expect(at()).toBe(since.files[0]?.path); expect(pane()?.querySelector(".rv-body .diff")).not.toBeNull(); });
};

beforeEach(() => {
  localStorage.clear(); mocks.heard.clear(); mocks.sent.mockClear(); mocks.called = []; mocks.trash.clear();
  const host = gitHost(); mocks.host = host;
  host.run("init", "-q", "-b", "main");
  host.put("cart.ts", "one\ntwo\nthree\n"); host.put("gone.ts", "gone\n"); host.put("old.ts", "old\n"); host.put("other.ts", "x\n"); host.commit("Begin");
  host.put("cart.ts", "one, mine\ntwo, broken\nthree\n"); host.remove("gone.ts"); host.put("new.ts", "new\n"); host.put("old.ts", "newer\n"); host.put("other.ts", "changed long before it passed\n"); host.put("server.pem", "KEY\n");
});
afterEach(() => { act(() => render(null, root)); root.remove(); mocks.host.end(); });

it("shows just those files, each beside how it was when the command passed", async () => {
  await open();
  expect(pane()?.querySelector(".rv-of")?.textContent).toBe("File 1 of 5");
  expect([rows("del"), rows("add")]).toEqual([["two"], ["two, broken"]]); // "one, mine" was there when it passed, though it is in no commit
  expect(pane()?.querySelector(".rv-what .s")?.textContent).toBe("When npm test passed, 20 minutes ago → saved file");
  expect(named("Looks fine")).toBeUndefined();
  await next("gone.ts"); await soon(() => expect(rows("del")).toEqual(["gone"]));
  await next("new.ts"); await soon(() => expect(rows("add")).toEqual(["new"]));
  await next("old.ts"); await soon(() => expect([rows("del"), rows("add")]).toEqual([["old"], ["newer"]]));
  await next("server.pem"); await soon(() => expect(pane()?.textContent).toContain("It may hold passwords or keys, so no copy of it was kept."));
  expect(named(PUT)).toBeUndefined();
  expect(named("Next file")?.hasAttribute("disabled")).toBe(true);
  await press(named("Close"));
  expect(pane()).toBeNull();
});

it("never compares with another version than the one that was there", async () => {
  await open({ files: [{ path: "cart.ts", was: { text: "one\n" } }, { path: "old.ts", was: { blob: "0".repeat(40) } }] });
  await next("old.ts");
  await soon(() => expect(pane()?.textContent).toContain("Git no longer shows it as it was then."));
  expect(named(PUT)).toBeUndefined();
});

it("puts a file back to when it passed, and undoes that", async () => {
  await open();
  await soon(() => expect(named(PUT)).toBeTruthy());
  await press(named(PUT));
  await soon(() => expect(line()).toBe("cart.ts is as it was when it passed."));
  expect(h().text("cart.ts")).toBe("one, mine\ntwo\nthree\n");
  await soon(() => expect(pane()?.textContent).toContain("The same as when it passed"));
  await press(named("Undo"));
  await soon(() => expect(h().text("cart.ts")).toBe("one, mine\ntwo, broken\nthree\n"));
  await soon(() => expect(line()).toContain("Undone."));

  await next("gone.ts"); await soon(() => expect(named("Bring this file back")).toBeTruthy());
  await press(named("Bring this file back"));
  await soon(() => expect(h().text("gone.ts")).toBe("gone\n"));

  await next("new.ts"); await soon(() => expect(named("Remove this new file")).toBeTruthy());
  await press(named("Remove this new file"));
  await soon(() => expect(line()).toBe("new.ts is in the Trash."));
  expect(mocks.called).toEqual([["files.trash.v1", { path: "new.ts" }]]);
  await press(named("Undo"));
  await soon(() => expect(h().text("new.ts")).toBe("new\n"));
});

it("asks first when the file changed since it was looked at, and Undo never loses a later change", async () => {
  await open();
  await soon(() => expect(named(PUT)).toBeTruthy());
  h().put("cart.ts", "mine, later\n");
  await press(named(PUT));
  await soon(() => expect(line()).toContain("cart.ts was changed since you looked at it"));
  expect(h().text("cart.ts")).toBe("mine, later\n");
  await press(named("Look at the difference"));
  await soon(() => expect(rows("del")).toEqual(["mine, later"]));
  await press(named("Put it back"));
  await soon(() => expect(h().text("cart.ts")).toBe("one, mine\ntwo\nthree\n"));
  h().put("cart.ts", "later still\n");
  await press(named("Undo"));
  await soon(() => expect(line()).toContain("It was changed since, so Undo would lose that."));
  expect(h().text("cart.ts")).toBe("later still\n");
});

it("hands the command, what failed and these changes to the Agent, and nothing of a file that may hold secrets", async () => {
  await open();
  await press(named("Ask the Agent"));
  await soon(() => expect(mocks.sent).toHaveBeenCalledTimes(1));
  const { intent, data } = (mocks.sent.mock.lastCall ?? [])[0] as { intent: string; data: { prompt: string; attachments: { title: string; text: string; ran?: unknown }[] } };
  expect(intent).toBe("ask.agent");
  expect(data.prompt).toBe("`npm test` passed 20 minutes ago and fails now. Find out which of the changes since then broke it, and fix that. Not attached, because it may hold passwords or keys: server.pem.");
  expect(data.attachments[0]).toEqual({ kind: "terminal", title: "npm test", text: "Command: npm test\nExit code: 1", ran: { command: "npm test" } });
  expect(data.attachments[1]?.text).toContain("-two\n+two, broken"); expect(data.attachments[1]?.text).toContain("--- old.ts, when it passed\n+++ old.ts, now\n-old\n+newer");
  expect(data.attachments[1]?.text).not.toMatch(/KEY|long before/);
});

it("steps aside for the file that is edited, with the way back in the status bar", async () => {
  await open();
  await press(named("Edit here"));
  await soon(() => { expect(pane()).toBeNull(); expect(named("Back to what changed")).toBeTruthy(); });
  await press(named("Back to what changed"));
  await soon(() => expect(at()).toBe("cart.ts"));
});
